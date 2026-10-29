import type { Context, JsonValue } from "@earendil-works/chord";
import { type AssistantMessage, Type } from "@earendil-works/pi-ai";
import {
  AgentDoc,
  AssistantEntry,
  type ConversationId,
  configure,
  defineDoc,
  defineExtension,
  defineTask,
  defineTool,
  type DocumentReader,
  type EntryId,
  InboxDoc,
  LiveDoc,
  type ToolExecutionResult,
  type Tx,
} from "@earendil-works/pi-durable";
import type { Logger } from "pino";

import { ModelTier } from "@/definitions/models.defn";
import { ACTIVITY_EXTENSION_NAME } from "@/server/agent/activityExtension";
import { failedReplyNotice } from "@/server/agent/agentHarness";
import {
  ASSISTANT_EXTENSION_NAME,
  answerText,
} from "@/server/agent/assistantExtension";
import { KEEP_AWAKE_EXTENSION_NAME } from "@/server/agent/keepAwakeExtension";
import { type Redactor, redactJson } from "@/server/agent/redaction";
import { THREADS_EXTENSION_NAME } from "@/server/agent/threadsExtension";
import { TIMERS_EXTENSION_NAME } from "@/server/agent/timersExtension";
import { WEBHOOKS_EXTENSION_NAME } from "@/server/agent/webhookExtension";
import { tierModel } from "@/server/models/tiers";

const SUBAGENT_EXTENSION_NAME = "subagents";
export const SUBAGENT_REPORT_KIND = "subagent.report";
const SUBAGENT_NAME_PATTERN = /^[a-z0-9][a-z0-9-]{0,39}$/;
const INSTRUCTION_MAX_LENGTH = 20_000;
const FAILURE_DETAIL_MAX_LENGTH = 1000;
const EXCLUDED_EXTENSIONS = [
  ACTIVITY_EXTENSION_NAME,
  ASSISTANT_EXTENSION_NAME,
  KEEP_AWAKE_EXTENSION_NAME,
  SUBAGENT_EXTENSION_NAME,
  THREADS_EXTENSION_NAME,
  TIMERS_EXTENSION_NAME,
  WEBHOOKS_EXTENSION_NAME,
];
export const SUBAGENT_REPORT_TAG = "subagent_report";

type SubagentRecord = {
  name: string;
  conversationId: ConversationId;
  tier?: ModelTier;
  reportedAnswers: EntryId[];
};

export const SubagentsDoc = defineDoc<{ agents: SubagentRecord[] }>({
  kind: "agent.subagents",
  version: 1,
  scope: "conversation",
  history: "latest",
  fork: "initial",
  initial: () => ({ agents: [] }),
});

const terminal = <R>(
  outcome: { status: "completed"; result: R } | { status: "aborted" },
) => ({ status: "terminal", outcome }) as const;

const SubagentAnchor = defineTask<null, { phase: "done" }, null>({
  name: "agent.subagent-anchor",
  version: 1,
  initial: () => ({ phase: "done" }),
  phases: {
    done: (_task, runtime, context) =>
      runtime.commit(
        () => terminal({ status: "completed", result: null }),
        context,
      ),
  },
  abort: (_task, runtime, context) =>
    runtime.commit(() => terminal({ status: "aborted" }), context),
});

type ReporterInput = {
  name: string;
  conversationId: ConversationId;
  instruction: string;
};

type ReporterState =
  | { phase: "deliver" }
  | { phase: "report"; report: string | null };

type SubagentDeps = {
  hold: () => () => void;
  redactor: Pick<Redactor, "redact">;
  logger: Pick<Logger, "warn">;
};

function recordTier(agent: SubagentRecord | undefined): ModelTier {
  return agent?.tier ?? "medium";
}

async function useTierModel(
  tx: Tx,
  mainId: ConversationId,
  childId: ConversationId,
  name: string,
) {
  const registry = await tx.doc(SubagentsDoc, mainId);
  const model = tierModel(
    recordTier(registry.agents.find((agent) => agent.name === name)),
  );
  const child = await tx.doc(AgentDoc, childId);
  if (
    child.model?.provider === model.provider &&
    child.model.modelId === model.modelId
  ) {
    return;
  }
  await configure(tx, childId, { model, thinkingLevel: null });
}

function createReporter(deps: SubagentDeps) {
  return defineTask<ReporterInput, ReporterState, null>({
    name: "agent.subagent-reporter",
    version: 1,
    initial: () => ({ phase: "deliver" }),
    phases: {
      deliver: async (task, runtime, context) => {
        const { name, conversationId, instruction } = task.input;
        const release = deps.hold();
        try {
          const child = await runtime.conversation(conversationId, context);
          if (child === undefined) {
            await runtime.commit(
              () => ({
                status: "running",
                checkpoint: {
                  phase: "report",
                  report: formatReport(
                    name,
                    "failed",
                    "Its conversation is missing.",
                  ),
                },
              }),
              context,
            );
            return;
          }
          await runtime.commit(async (tx) => {
            await useTierModel(
              tx,
              runtime.conversationId,
              conversationId,
              name,
            );
          }, context);
          const submission = await child.submit(
            {
              type: "input",
              content: instruction,
              requestId: `subagent:${String(task.id)}`,
              whenBusy: "steer",
            },
            context,
          );
          const settled = await submission.wait(context);
          if (settled.status === "unanswered" && settled.reason !== "aborted") {
            const inbox = await runtime.snapshot(
              InboxDoc,
              conversationId,
              context,
            );
            if ((inbox?.items.length ?? 0) > 0) {
              await child.submit(
                {
                  type: "input",
                  content:
                    "[notice] Your last run failed. Continue with the instructions that are still open.",
                  requestId: `subagent-notice:${String(task.id)}`,
                  whenBusy: "followUp",
                },
                context,
              );
            }
          }
          await runtime.commit(async (tx) => {
            const next = (report: string | null) =>
              ({
                status: "running",
                checkpoint: { phase: "report", report },
              }) as const;
            if (settled.status === "unanswered") {
              if (settled.reason === "aborted") return next(null);
              return next(
                formatReport(
                  name,
                  "failed",
                  failureText(deps.redactor, settled.reason, settled.detail),
                ),
              );
            }
            if (settled.type !== "input") return next(null);
            const state = await tx.doc(SubagentsDoc, runtime.conversationId);
            const agent = state.agents.find((entry) => entry.name === name);
            if (agent === undefined) return next(null);
            if (agent.reportedAnswers.includes(settled.answer)) {
              return next(null);
            }
            agent.reportedAnswers.push(settled.answer);
            const entry = await tx.entry(AssistantEntry, settled.answer);
            const message = entry?.model?.[0] as AssistantMessage | undefined;
            const text = message === undefined ? "" : answerText(message);
            return next(
              formatReport(
                name,
                "finished",
                deps.redactor.redact(text === "" ? "(no text)" : text),
              ),
            );
          }, context);
        } finally {
          release();
        }
      },
      report: async (task, runtime, context) => {
        const { report } = task.state.checkpoint;
        if (report !== null) {
          const release = deps.hold();
          try {
            const main = await runtime.conversation(
              runtime.conversationId,
              context,
            );
            const submission = await main?.submit(
              {
                type: "input",
                content: report,
                requestId: `subagent-report:${String(task.id)}`,
                whenBusy: "followUp",
                entry: {
                  kind: SUBAGENT_REPORT_KIND,
                  data: { name: task.input.name },
                },
              },
              context,
            );
            const settled = await submission?.wait(context);
            if (
              settled?.status === "unanswered" &&
              settled.reason !== "aborted"
            ) {
              deps.logger.warn(
                { subagent: task.input.name, reason: settled.reason },
                "The agent did not handle a subagent report",
              );
              const inbox = await runtime.snapshot(
                InboxDoc,
                runtime.conversationId,
                context,
              );
              if ((inbox?.items.length ?? 0) > 0) {
                await main?.submit(failedReplyNotice(settled.id), context);
              }
            }
          } finally {
            release();
          }
        }
        await runtime.commit(
          () => terminal({ status: "completed", result: null }),
          context,
        );
      },
    },
    abort: (_task, runtime, context) =>
      runtime.commit(() => terminal({ status: "aborted" }), context),
  });
}

function childInstructions(name: string): string {
  return [
    `You are the subagent "${name}".`,
    "Work on the task until it is done, then answer with a plain-text report for the main assistant: what you did, the result, and the paths of files you made on the machine.",
    "If you cannot finish, say what is missing and what you tried.",
  ].join("\n");
}

export function createSubagentExtension(deps: SubagentDeps) {
  const reporter = createReporter(deps);

  const tool = defineTool({
    name: "subagent",
    description: `Manage background subagents that work in parallel with you. Actions: start (name, tier, message: the task), send (name, message: new instructions; also resumes a finished or cancelled subagent), cancel (name: stops its current work and running commands), status (name, or all subagents without one). Starting returns at once. A report arrives as an input with a <${SUBAGENT_REPORT_TAG}> block when a subagent finishes or fails; the user does not see it. A subagent remembers its earlier work.`,
    parameters: Type.Object({
      action: Type.Union([
        Type.Literal("start"),
        Type.Literal("send"),
        Type.Literal("cancel"),
        Type.Literal("status"),
      ]),
      name: Type.Optional(
        Type.String({
          pattern: SUBAGENT_NAME_PATTERN.source,
          description:
            "Short lowercase name with dashes, unique among your subagents, such as email-triage.",
        }),
      ),
      tier: Type.Optional(
        Type.Union(
          ModelTier.options.map((tier) => Type.Literal(tier)),
          {
            description:
              "Model tier for start; it stays for the life of the subagent. small: bulk or mechanical work such as triage, extraction and reformatting. medium: normal work, your own tier. large: hard reasoning, or a second opinion on a decision. A tier that the user did not set up uses the medium model. See /app/docs/features/subagents.md.",
          },
        ),
      ),
      message: Type.Optional(
        Type.String({ minLength: 1, maxLength: INSTRUCTION_MAX_LENGTH }),
      ),
    }),
    execute: async (args, api, context) => {
      const { action, name, tier, message } = args;
      if (tier !== undefined && action !== "start") {
        return failure("Only start takes a tier.");
      }
      const registry = (await api.snapshot(
        SubagentsDoc,
        api.conversationId,
        context,
      )) ?? { agents: [] };

      if (action === "status") {
        const agents =
          name === undefined
            ? registry.agents
            : registry.agents.filter((agent) => agent.name === name);
        if (agents.length === 0) {
          return text(
            name === undefined ? "No subagents." : `No subagent named ${name}.`,
          );
        }
        const lines = await Promise.all(
          agents.map(
            async (agent) =>
              `${agent.name} (${recordTier(agent)}): ${await subagentState(api, agent.conversationId, context)}`,
          ),
        );
        return text(lines.join("\n"));
      }

      if (name === undefined) return failure(`${action} needs a name.`);
      const existing = registry.agents.find((agent) => agent.name === name);

      if (action === "cancel") {
        if (existing === undefined) {
          return failure(`No subagent named ${name}.`);
        }
        const child = await api.conversation(existing.conversationId, context);
        await child?.abort(context);
        return text(
          `Cancelled the work of ${name}. Use send to give it new instructions.`,
        );
      }

      if (message === undefined) return failure(`${action} needs a message.`);
      if (action === "send" && existing === undefined) {
        return failure(`No subagent named ${name}. Use start.`);
      }

      const outcome = await api.commit(async (tx) => {
        const state = await tx.doc(SubagentsDoc, api.conversationId);
        let agent = state.agents.find((entry) => entry.name === name);
        if (action === "start") {
          if (tier === undefined) return "noTier" as const;
          if (agent !== undefined) return "taken" as const;
          const anchor = await tx.createTask(SubagentAnchor, null, {
            ownership: { kind: "conversation" },
            background: true,
          });
          const child = await tx.createConversation({
            ownership: { kind: "task", taskId: anchor },
          });
          await configure(tx, child.id, {
            extensions: {
              remove: EXCLUDED_EXTENSIONS.map((excluded) => ({
                name: excluded,
              })),
            },
            instructions: childInstructions(name),
          });
          agent = {
            name,
            conversationId: child.id,
            tier,
            reportedAnswers: [],
          };
          state.agents.push(agent);
        }
        if (agent === undefined) return "missing" as const;
        await tx.createTask(
          reporter,
          { name, conversationId: agent.conversationId, instruction: message },
          { ownership: { kind: "conversation" }, background: true },
        );
        return "ok" as const;
      }, context);

      switch (outcome) {
        case "noTier":
          return failure("start needs a tier.");
        case "taken":
          return failure(
            `A subagent named ${name} already exists. Use send, or choose another name.`,
          );
        case "missing":
          return failure(`No subagent named ${name}. Use start.`);
        case "ok":
          return text(
            action === "start"
              ? `Started ${name}. Its report arrives when it finishes.`
              : `Sent to ${name}. Its report arrives when it finishes.`,
          );
      }
    },
  });

  return defineExtension({
    name: SUBAGENT_EXTENSION_NAME,
    tools: [tool],
    tasks: [SubagentAnchor, reporter],
  });
}

async function subagentState(
  reader: DocumentReader,
  conversationId: ConversationId,
  context: Context,
): Promise<string> {
  const live = await reader.snapshot(LiveDoc, conversationId, context);
  if (live?.run !== undefined) return "working";
  const inbox = await reader.snapshot(InboxDoc, conversationId, context);
  if ((inbox?.items.length ?? 0) > 0) return "queued";
  return "idle (send resumes it)";
}

function formatReport(
  name: string,
  status: "finished" | "failed",
  body: string,
): string {
  // bearer:disable javascript_lang_manual_html_sanitization
  const escaped = body.replace(
    new RegExp(`<(/?${SUBAGENT_REPORT_TAG})`, "gi"),
    "&lt;$1",
  );
  return `<${SUBAGENT_REPORT_TAG} name="${name}" status="${status}">\n${escaped}\n</${SUBAGENT_REPORT_TAG}>`;
}

function failureText(
  redactor: Pick<Redactor, "redact">,
  reason: string,
  detail: JsonValue | undefined,
): string {
  const redacted = redactJson(redactor, detail);
  const detailText =
    redacted === undefined
      ? ""
      : typeof redacted === "string"
        ? redacted
        : JSON.stringify(redacted);
  const shortened =
    detailText.length > FAILURE_DETAIL_MAX_LENGTH
      ? `${detailText.slice(0, FAILURE_DETAIL_MAX_LENGTH)}…`
      : detailText;
  const reasonText = redactor.redact(reason);
  return shortened === ""
    ? `Reason: ${reasonText}.`
    : `Reason: ${reasonText}. ${shortened}`;
}

function text(value: string): ToolExecutionResult {
  return { output: [{ type: "text", text: value }] };
}

function failure(value: string): ToolExecutionResult {
  return { output: [{ type: "text", text: value }], isError: true };
}
