import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import type { Models } from "@earendil-works/pi-ai";
import {
  createRegistry,
  type Conversation,
  type Extension,
  Harness,
  InboxDoc,
  type InputSubmissionDraft,
  type ModelRef,
  type Storage,
  type SubmissionId,
} from "@earendil-works/pi-durable";
import type { ExecutionEnv } from "@earendil-works/pi-durable/env";
import { openNodeSqliteStorage } from "@earendil-works/pi-durable/storage/sqlite/node";
import type { Logger } from "pino";

import { FileCredentialStore } from "@/server/agent/FileCredentialStore";
import { AGENT_MODEL, createAgentModels } from "@/server/agent/models";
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
  start(extensions: readonly Extension[]): Promise<void>;
  submit(draft: InputSubmissionDraft): Promise<AgentReply>;
  enqueue(draft: InputSubmissionDraft): Promise<void>;
  close(): Promise<void>;
};

type Opened = { harness: Harness; root: Conversation };

export function createAgentHarness(options: {
  openStorage: () => Promise<Storage>;
  models: Models;
  model: ModelRef;
  logger: Logger;
  env?: ExecutionEnv;
  redactor: Pick<Redactor, "redact">;
}): AgentHarness {
  const context = BACKGROUND_CONTEXT;
  const registry = createRegistry();
  let opened: Promise<Opened> | undefined;

  async function open(): Promise<Opened> {
    const harness = await Harness.open(
      await options.openStorage(),
      {
        models: options.models,
        registry,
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
    harness.resume();
    const root = await harness.root(context, {
      agent: { model: options.model },
    });
    return { harness, root };
  }

  function getOpened(): Promise<Opened> {
    if (opened === undefined) {
      const current = open();
      opened = current;
      current.then(
        ({ harness }) => {
          void harness.closed.then(() => {
            if (opened === current) opened = undefined;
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
    async start(extensions) {
      for (const extension of extensions) {
        registry.install(extension);
      }
      await getOpened();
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
    async close() {
      const current = opened;
      opened = undefined;
      if (current !== undefined) {
        await (await current).harness.close(context);
      }
    },
  };
}

declare global {
  var sharedAgentHarnesses: Map<string, AgentHarness> | undefined;
}

export function getSharedAgentHarness(
  deps: { logger: Logger; claudeCommand: string },
  paths: Pick<Paths, "agentDatabaseFile" | "authFile" | "claudeConfig">,
  env: ExecutionEnv,
  redactor: Pick<Redactor, "redact">,
): AgentHarness {
  globalThis.sharedAgentHarnesses ??= new Map();
  let harness = globalThis.sharedAgentHarnesses.get(paths.agentDatabaseFile);
  if (harness === undefined) {
    harness = createAgentHarness({
      openStorage: () => openNodeSqliteStorage(paths.agentDatabaseFile),
      models: createAgentModels(new FileCredentialStore(paths.authFile), {
        command: deps.claudeCommand,
        configDir: paths.claudeConfig,
      }),
      model: AGENT_MODEL,
      logger: deps.logger,
      env,
      redactor,
    });
    globalThis.sharedAgentHarnesses.set(paths.agentDatabaseFile, harness);
  }
  return harness;
}
