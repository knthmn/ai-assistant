import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import type { Models } from "@earendil-works/pi-ai";
import {
  createRegistry,
  type Conversation,
  type ConversationId,
  type Extension,
  Harness,
  InboxDoc,
  type InputSubmissionDraft,
  type Storage,
  type SubmissionId,
  type TaskGraph,
  type TaskId,
} from "@earendil-works/pi-durable";
import type { ExecutionEnv } from "@earendil-works/pi-durable/env";
import { openNodeSqliteStorage } from "@earendil-works/pi-durable/storage/sqlite/node";
import type { Logger } from "pino";

import type { AgentLiveStatusDto } from "@/definitions/agentStatus.defn";
import { AgentsDoc } from "@/server/agent/agentRegistry";
import {
  type AgentState,
  chatProgress,
  IDLE_AGENT_STATE,
  placedChatMessageIds,
  rootWorking,
  sameAgentState,
  agentsWorking,
} from "@/server/agent/agentState";
import { readLiveStatuses } from "@/server/agent/liveStatusExtension";
import { type Redactor, redactErrorForLog } from "@/server/agent/redaction";
import type { Paths } from "@/server/paths";

export function failedReplyNotice(failed: SubmissionId): InputSubmissionDraft {
  return {
    type: "input",
    content:
      "[notice] Your last reply failed. Answer the messages that are still open.",
    requestId: `notice:${failed}`,
    whenBusy: "followUp",
    entry: { kind: "chat.notice", data: { failedSubmission: failed } },
  };
}

export type AgentReply =
  | { status: "done" }
  | { status: "unanswered"; reason: string; detail: string | undefined };

export type AgentHarness = {
  start(
    extensions: readonly Extension[],
    options?: { assistantExcluded?: readonly string[] },
  ): Promise<void>;
  submit(draft: InputSubmissionDraft): Promise<AgentReply>;
  enqueue(draft: InputSubmissionDraft): Promise<void>;
  state(): AgentState;
  watch(listener: (state: AgentState) => void): () => void;
  liveStatuses(): Promise<AgentLiveStatusDto[]>;
  watchWork(listener: () => void): () => void;
  placedChatMessageIds(): string[];
  abortConversation(id: ConversationId): Promise<void>;
  abortTask(id: TaskId): Promise<void>;
  close(): Promise<void>;
};

type Opened = {
  harness: Harness;
  root: Conversation;
  graph: () => TaskGraph;
  state: () => AgentState;
  placed: () => string[];
  dispose: () => void;
};

type AgentModel = { provider: string; modelId: string };

export const COMPACTION_BACKGROUND_TOKENS = 49_152;

export function createAgentHarness(options: {
  openStorage: () => Promise<Storage>;
  models: Models;
  activeModel: () => AgentModel;
  logger: Logger;
  env?: ExecutionEnv;
  redactor: Pick<Redactor, "redact">;
}): AgentHarness {
  const context = BACKGROUND_CONTEXT;
  const registry = createRegistry();
  let opened: Promise<Opened> | undefined;
  let active: Opened | undefined;
  let published = IDLE_AGENT_STATE;
  let assistantExcluded: readonly string[] = [];
  const listeners = new Set<(state: AgentState) => void>();
  const workListeners = new Set<() => void>();

  function publishWork() {
    for (const listener of workListeners) listener();
  }

  function publish() {
    const next = active?.state() ?? IDLE_AGENT_STATE;
    if (sameAgentState(next, published)) return;
    published = next;
    for (const listener of listeners) listener(next);
  }

  async function observe(harness: Harness, root: Conversation) {
    const view = await root.viewState(context);
    const graph = await harness.taskGraph(context);
    const state = (): AgentState => ({
      working: rootWorking(view.value),
      agentsWorking: agentsWorking(graph.value, root.id),
      ...chatProgress(view.value),
    });
    const unsubscribeView = view.subscribe(publish);
    const unsubscribeGraph = graph.subscribe(() => {
      publish();
      publishWork();
    });
    return {
      graph: () => graph.value,
      state,
      placed: () => placedChatMessageIds(view.value),
      dispose: () => {
        unsubscribeView();
        unsubscribeGraph();
        view.dispose();
        graph.dispose();
      },
    };
  }

  async function open(): Promise<Opened> {
    const harness = await Harness.open(
      await options.openStorage(),
      {
        models: options.models,
        registry,
        settings: {
          compaction: { backgroundTokens: COMPACTION_BACKGROUND_TOKENS },
          steeringMode: "all",
        },
        env: () => options.env,
        onReport: (error) => {
          options.logger.error(
            {
              err: redactErrorForLog(options.redactor, error),
            },
            "Agent harness reported an error",
          );
        },
      },
      context,
    );
    const root = await harness.root(context);
    await applyModel(root, options.activeModel());
    await excludeFromAssistant(root);
    harness.resume();
    const observer = await observe(harness, root);
    return { harness, root, ...observer };
  }

  async function applyModel(root: Conversation, selection: AgentModel) {
    const agent = await root.agent(context);
    if (
      agent.model?.provider === selection.provider &&
      agent.model.modelId === selection.modelId
    ) {
      return;
    }
    await root.configure(
      {
        model: { provider: selection.provider, modelId: selection.modelId },
        thinkingLevel: null,
      },
      context,
    );
  }

  async function excludeFromAssistant(root: Conversation) {
    const agent = await root.agent(context);
    const selected = new Set(
      agent.extensions.map((extension) => extension.name),
    );
    if (!assistantExcluded.some((name) => selected.has(name))) return;
    await root.configure(
      { extensions: { remove: assistantExcluded.map((name) => ({ name })) } },
      context,
    );
  }

  function setActive(value: Opened | undefined, previous?: Opened) {
    if (previous !== undefined && active !== previous) return;
    active = value;
    publish();
  }

  function getOpened(): Promise<Opened> {
    if (opened === undefined) {
      const current = open();
      opened = current;
      current.then(
        (value) => {
          setActive(value);
          void value.harness.closed.then(() => {
            value.dispose();
            if (opened === current) opened = undefined;
            setActive(undefined, value);
          });
        },
        () => {
          if (opened === current) opened = undefined;
        },
      );
    }
    return opened;
  }

  async function placeQueuedInputs(
    { harness, root }: Opened,
    failed: SubmissionId,
  ) {
    const inbox = await harness.snapshot(InboxDoc, root.id, context);
    if (inbox === undefined || inbox.items.length === 0) return;
    await root.submit(failedReplyNotice(failed), context);
  }

  return {
    async start(extensions, startOptions) {
      for (const extension of extensions) {
        registry.install(extension);
      }
      assistantExcluded = startOptions?.assistantExcluded ?? [];
      const current = await getOpened();
      await excludeFromAssistant(current.root);
    },
    async submit(draft) {
      const current = await getOpened();
      const submission = await current.root.submit(draft, context);
      const settled = await submission.wait(context);
      if (settled.status === "done") {
        return { status: "done" };
      }
      await placeQueuedInputs(current, submission.id);
      return {
        status: "unanswered",
        reason: settled.reason ?? "unknown",
        detail:
          settled.detail === undefined
            ? undefined
            : JSON.stringify(settled.detail),
      };
    },
    async enqueue(draft) {
      const current = await getOpened();
      const submission = await current.root.submit(draft, context);
      void submission
        .wait(context)
        .then(async (settled) => {
          if (settled.status === "done") return;
          options.logger.warn(
            {
              requestId: draft.requestId,
              reason: settled.reason,
              detail:
                settled.detail === undefined
                  ? undefined
                  : options.redactor.redact(JSON.stringify(settled.detail)),
            },
            "The agent did not handle the input",
          );
          await placeQueuedInputs(current, submission.id);
        })
        .catch((error: unknown) => {
          options.logger.error(
            { err: redactErrorForLog(options.redactor, error) },
            "Could not follow the input to the agent",
          );
        });
    },
    state() {
      return active?.state() ?? IDLE_AGENT_STATE;
    },
    watch(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    async liveStatuses() {
      if (active === undefined) return [];
      const current = active;
      const registry = await current.harness.snapshot(
        AgentsDoc,
        current.root.id,
        context,
      );
      return readLiveStatuses(
        current.harness,
        registry?.agents ?? [],
        current.graph(),
        context,
        { redact: (text) => options.redactor.redact(text) },
      );
    },
    watchWork(listener) {
      workListeners.add(listener);
      return () => {
        workListeners.delete(listener);
      };
    },
    placedChatMessageIds() {
      return active?.placed() ?? [];
    },
    async abortConversation(id) {
      if (opened === undefined) return;
      const current = await opened;
      const conversation = await current.harness.conversation(id, context);
      await conversation?.abort(context);
    },
    async abortTask(id) {
      if (opened === undefined) return;
      const current = await opened;
      await current.harness.abortTask(id, context);
    },
    async close() {
      const closing = opened;
      opened = undefined;
      if (closing !== undefined) {
        const value = await closing;
        value.dispose();
        setActive(undefined, value);
        await value.harness.close(context);
      }
    },
  };
}

declare global {
  var sharedAgentHarnesses: Map<string, AgentHarness> | undefined;
}

export function getSharedAgentHarness(
  deps: { logger: Logger },
  paths: Pick<Paths, "agentDatabaseFile">,
  models: Models,
  activeModel: () => AgentModel,
  env: ExecutionEnv,
  redactor: Pick<Redactor, "redact">,
): AgentHarness {
  globalThis.sharedAgentHarnesses ??= new Map();
  let harness = globalThis.sharedAgentHarnesses.get(paths.agentDatabaseFile);
  if (harness === undefined) {
    harness = createAgentHarness({
      openStorage: () => openNodeSqliteStorage(paths.agentDatabaseFile),
      models,
      activeModel,
      logger: deps.logger,
      env,
      redactor,
    });
    globalThis.sharedAgentHarnesses.set(paths.agentDatabaseFile, harness);
  }
  return harness;
}
