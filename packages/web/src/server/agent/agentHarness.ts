import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import type { Models } from "@earendil-works/pi-ai";
import {
  createRegistry,
  type Conversation,
  type ConversationId,
  type ConversationView,
  type Cursor,
  type EntryId,
  type Extension,
  Harness,
  InboxDoc,
  type InputEntry,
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
  advanceChatHistory,
  type AgentState,
  type ChatHistory,
  IDLE_AGENT_STATE,
  NO_CHAT_HISTORY,
  PLACED_IDS_LIMIT,
  rewindChatHistory,
  rootWorking,
  sameAgentState,
} from "@/server/agent/agentState";
import { readAgentStatuses } from "@/server/agent/agentStatuses";
import {
  currentChatWork,
  queuedChatWork,
  runStart,
} from "@/server/agent/chatWork";
import { BACKGROUND_INPUT_WHEN_BUSY } from "@/server/agent/inputOrder";
import { type Redactor, redactErrorForLog } from "@/server/agent/redaction";
import type { Paths } from "@/server/paths";

export function failedReplyNotice(failed: SubmissionId): InputSubmissionDraft {
  return {
    type: "input",
    content:
      "[notice] Your last reply failed. Answer the messages that are still open.",
    requestId: `notice:${failed}`,
    whenBusy: BACKGROUND_INPUT_WHEN_BUSY,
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
  withdraw(matches: (entry: InputEntry) => boolean): Promise<void>;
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
  graph: () => TaskGraph | undefined;
  state: () => AgentState;
  placed: () => string[];
  dispose: () => void;
};

type AgentModel = { provider: string; modelId: string };

export const COMPACTION_BACKGROUND_TOKENS = 49_152;
const HISTORY_PAGE_SIZE = 100;
const PLACED_REPAIR_PAGES = 10;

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

  async function historyProgress(
    root: Conversation,
    newest: EntryId | undefined,
    turnStart: EntryId | undefined,
  ): Promise<ChatHistory> {
    let history = NO_CHAT_HISTORY;
    if (newest === undefined) return history;
    let cursor: Cursor | undefined;
    let pagesAfterPlaced = 0;
    do {
      const page = await root.entries(
        { maxEntryId: newest },
        HISTORY_PAGE_SIZE,
        cursor,
        context,
      );
      history = rewindChatHistory(history, page.items);
      if (history.progress.placed) pagesAfterPlaced++;
      const oldest = page.items.at(-1)?.id;
      const turnRead =
        turnStart === undefined || oldest === undefined || oldest <= turnStart;
      if (
        turnRead &&
        (history.placedIds.length >= PLACED_IDS_LIMIT ||
          pagesAfterPlaced > PLACED_REPAIR_PAGES)
      ) {
        break;
      }
      cursor = page.next;
    } while (cursor !== undefined);
    return history;
  }

  async function catchUp(
    root: Conversation,
    history: ChatHistory,
    after: EntryId,
    newest: EntryId,
  ): Promise<ChatHistory> {
    let next = history;
    let cursor: Cursor | undefined;
    do {
      const page = await root.entries(
        {
          minEntryId: (after + 1) as EntryId,
          maxEntryId: newest,
          order: "ascending",
        },
        HISTORY_PAGE_SIZE,
        cursor,
        context,
      );
      next = advanceChatHistory(next, page.items);
      cursor = page.next;
    } while (cursor !== undefined);
    return next;
  }

  async function observe(harness: Harness, root: Conversation) {
    let view: ConversationView | undefined;
    let graph: TaskGraph | undefined;
    let history = NO_CHAT_HISTORY;
    let seen: EntryId | undefined;
    let loading: Promise<void> | undefined;
    let pending = false;
    let detached = false;
    let scheduled = false;

    function schedule() {
      if (scheduled) return;
      scheduled = true;
      queueMicrotask(() => {
        scheduled = false;
        publish();
      });
    }

    function reportLoadError(error: unknown) {
      options.logger.error(
        { err: redactErrorForLog(options.redactor, error) },
        "Could not read the chat progress of the agent",
      );
    }

    function load(): Promise<void> {
      if (loading !== undefined) {
        pending = true;
        return loading;
      }
      const current = view;
      const newest = current?.entries.at(-1)?.id ?? current?.before;
      const read =
        seen === undefined || newest === undefined
          ? historyProgress(
              root,
              newest,
              current === undefined ? undefined : runStart(current),
            )
          : catchUp(root, history, seen, newest);
      const run = read.then(
        (loaded) => {
          loading = undefined;
          if (detached) return;
          history = loaded;
          seen = newest;
          if (pending || (view !== undefined && view !== current)) {
            pending = false;
            if (view !== undefined) advance(view);
          }
          schedule();
        },
        (error: unknown) => {
          loading = undefined;
          pending = false;
          throw error;
        },
      );
      loading = run;
      return run;
    }

    function advance(current: ConversationView) {
      view = current;
      if (loading !== undefined) {
        pending = true;
        return;
      }
      if (seen === undefined || (current.before ?? 0) > seen) {
        pending = true;
        queueMicrotask(() => {
          if (detached || loading !== undefined || !pending) return;
          pending = false;
          load().catch(reportLoadError);
        });
        return;
      }
      const after = seen;
      history = advanceChatHistory(
        history,
        current.entries.filter((entry) => entry.id > after),
      );
      history = { ...history, work: currentChatWork(history.work, current) };
      seen = current.entries.at(-1)?.id ?? seen;
    }

    const conversation = await harness.observeConversation(
      root.id,
      {
        advance: (call) => {
          if (call.kind !== "value") return;
          advance(call.value);
          schedule();
        },
        end: () => undefined,
      },
      context,
    );
    const tasks = await harness
      .observeTaskGraph(
        {
          advance: (call) => {
            if (call.kind !== "value") return;
            graph = call.value;
            schedule();
            publishWork();
          },
          end: () => undefined,
        },
        context,
      )
      .catch((error: unknown) => {
        conversation.detach();
        throw error;
      });
    view ??= conversation.value;
    graph ??= tasks.value;
    function dispose() {
      detached = true;
      conversation.detach();
      tasks.detach();
    }
    try {
      await load();
    } catch (error) {
      dispose();
      throw error;
    }

    const state = (): AgentState => {
      const { placed: _placed, ...chat } = history.progress;
      return {
        working: view === undefined ? false : rootWorking(view),
        chatWork:
          view === undefined
            ? []
            : [
                ...currentChatWork(history.work, view).map(({ work }) => work),
                ...queuedChatWork(view),
              ],
        ...chat,
      };
    };
    return {
      graph: () => graph,
      state,
      placed: () => [...history.placedIds],
      dispose,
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
        onReport: (report) => {
          options.logger.error(
            {
              kind: report.kind,
              err: redactErrorForLog(options.redactor, report.error),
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
    const observer = await observe(harness, root).catch(
      async (error: unknown) => {
        await harness.close(context);
        throw error;
      },
    );
    const value = { harness, root, ...observer };
    setActive(value);
    harness.resume();
    return value;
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
    publishWork();
  }

  function getOpened(): Promise<Opened> {
    if (opened === undefined) {
      const current = open();
      opened = current;
      current.then(
        (value) => {
          void value.harness.closed.then(() => {
            value.dispose();
            if (opened === current) opened = undefined;
            setActive(undefined, value);
          });
        },
        () => {
          if (opened !== current) return;
          opened = undefined;
          setActive(undefined);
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

  const withdrawn = new Set<SubmissionId>();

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
          if (settled.status === "done" || withdrawn.delete(submission.id))
            return;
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
    async withdraw(matches) {
      if (opened === undefined) return;
      const { harness, root } = await opened;
      const inbox = await harness.snapshot(InboxDoc, root.id, context);
      for (const item of inbox?.items ?? []) {
        if (
          item.mode === "write" ||
          item.entry === undefined ||
          !matches(item.entry)
        )
          continue;
        const submission = await harness.submission(item.id, context);
        if (submission === undefined) continue;
        withdrawn.add(item.id);
        if ((await submission.abort(context)) !== "aborted")
          withdrawn.delete(item.id);
      }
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
      const graph = active?.graph();
      if (active === undefined || graph === undefined) return [];
      const { harness, root } = active;
      const registered = await harness.snapshot(AgentsDoc, root.id, context);
      return readAgentStatuses(
        harness,
        registered?.agents ?? [],
        graph,
        (text) => options.redactor.redact(text),
        context,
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
