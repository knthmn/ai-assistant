import type { Context } from "@earendil-works/chord/context";
import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import type { JsonValue } from "@earendil-works/chord/json";
import type { AssistantMessage } from "@earendil-works/pi-ai";
import {
  AgentDoc,
  AssistantEntry,
  type ConversationId,
  configure,
  defineExtension,
  defineTask,
  defineTool,
  type DocumentReader,
  type EntryRecord,
  hook,
  section,
  type EntryId,
  InboxDoc,
  type InputSubmissionDraft,
  LiveDoc,
  type TaskId,
  type ToolExecutionApi,
  type ToolExecutionResult,
  ToolTask,
  type ToolRegistration,
  type Tx,
} from "@earendil-works/pi-durable";
import type { Logger } from "pino";
import { Type } from "typebox";

import { ModelTier } from "@/definitions/models.defn";
import { MAIN_THREAD, type ThreadRef } from "@/definitions/thread.defn";
import { ACTIVITY_EXTENSION_NAME } from "@/server/agent/activityExtension";
import { failedReplyNotice } from "@/server/agent/agentHarness";
import {
  type AgentRecord,
  AgentsDoc,
  agentTitle,
  currentThread,
  type WaitingReport,
} from "@/server/agent/agentRegistry";
import {
  ASSISTANT_EXTENSION_NAME,
  answerText,
} from "@/server/agent/assistantExtension";
import { REPLY_TOOL_NAME } from "@/server/agent/chatWork";
import { formatLocalTime } from "@/server/agent/formatLocalTime";
import { BACKGROUND_INPUT_WHEN_BUSY } from "@/server/agent/inputOrder";
import { KEEP_AWAKE_EXTENSION_NAME } from "@/server/agent/keepAwakeExtension";
import {
  LIVE_STATUS_EXTENSION_NAME,
  type LiveStatus,
  readLiveStatus,
} from "@/server/agent/liveStatusExtension";
import { type Redactor, redactJson } from "@/server/agent/redaction";
import {
  AGENT_THREAD_DESCRIPTION,
  AGENT_THREAD_NOT_FOUND_TEXT,
  NO_THREAD,
  parseAgentThread,
} from "@/server/agent/threadLabel";
import { THREADS_EXTENSION_NAME } from "@/server/agent/threadsExtension";
import { TIMERS_EXTENSION_NAME } from "@/server/agent/timersExtension";
import { WEBHOOKS_EXTENSION_NAME } from "@/server/agent/webhookExtension";
import { tierModel } from "@/server/models/tiers";

const AGENTS_EXTENSION_NAME = "agents";
export const SUBAGENT_RUN_EXTENSION_NAME = "subagent-run";
export const RUN_SUBAGENT_TOOL_NAME = "run_subagent";
export const AGENT_REPORT_KIND = "agent.report";
const AGENT_INTERRUPT_KIND = "agent.interrupt";
const INTERRUPT_EXTENSION_NAME = "agent-interrupt";
const INTERRUPT_TAG = "[interrupt]";
export const PEEK_DEFAULT_COUNT = 5;
export const PEEK_MAX_COUNT = 20;
export const PEEK_ARGUMENTS_MAX_LENGTH = 100;
export const PEEK_ANSWER_MAX_LENGTH = 300;
const PEEK_SCAN_PAGE = 200;
const DELIVERY_POLL_MS = 20;
const AGENT_NAME_PATTERN = /^[a-z0-9][a-z0-9-]{0,39}$/;
const CALL_REF_PATTERN = /^[0-9]+\.[0-9]+$/;
const INSTRUCTION_MAX_LENGTH = 20_000;
const FAILURE_DETAIL_MAX_LENGTH = 1000;
const FIRST_TASK_MAX_LENGTH = 120;
const TITLE_MAX_LENGTH = 80;
export const AGENTS_SECTION_MAX = 30;
const EXCLUDED_EXTENSIONS = [
  ACTIVITY_EXTENSION_NAME,
  ASSISTANT_EXTENSION_NAME,
  KEEP_AWAKE_EXTENSION_NAME,
  AGENTS_EXTENSION_NAME,
  THREADS_EXTENSION_NAME,
  TIMERS_EXTENSION_NAME,
  WEBHOOKS_EXTENSION_NAME,
];
export const AGENT_REPORT_TAG = "agent_report";

const terminal = <R>(
  outcome: { status: "completed"; result: R } | { status: "aborted" },
) => ({ status: "terminal", outcome }) as const;

const AgentAnchor = defineTask<null, { phase: "done" }, null>({
  name: "agent.anchor",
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
  interrupt?: boolean;
  after?: TaskId;
};

type ReporterState =
  | { phase: "deliver" }
  | { phase: "report"; report: string | null };

type AgentsDeps = {
  hold: () => () => void;
  abortConversation?: (id: ConversationId) => Promise<void>;
  redactor: Pick<Redactor, "redact">;
  logger: Pick<Logger, "warn">;
};

type ReporterDeps = AgentsDeps & {
  redactor: Pick<Redactor, "redact" | "redactPartial">;
  abortTask: (id: TaskId) => Promise<void>;
};

type AgentToolDeps = ReporterDeps & {
  threads: {
    exists: (id: string) => boolean;
    label: (id: string) => string;
  };
  onChange?: () => void;
};

function recordTier(agent: AgentRecord | undefined): ModelTier {
  return agent?.tier ?? "medium";
}

async function useTierModel(
  tx: Tx,
  parentId: ConversationId,
  childId: ConversationId,
  name: string,
) {
  const registry = await tx.doc(AgentsDoc, parentId);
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

function createReporter(deps: ReporterDeps) {
  return defineTask<ReporterInput, ReporterState, null>({
    name: "agent.reporter",
    version: 1,
    initial: () => ({ phase: "deliver" }),
    phases: {
      deliver: async (task, runtime, context) => {
        const { name, conversationId } = task.input;
        const release = deps.hold();
        try {
          const child = await runtime.conversation(conversationId, context);
          if (child === undefined) {
            await runtime.commit(async (tx) => {
              const { agents } = await tx.doc(
                AgentsDoc,
                runtime.conversationId,
              );
              const agent = agents.find((entry) => entry.name === name);
              if (agent !== undefined) await markReporting(tx, agent, task.id);
              return reportNext(
                formatReport(name, "failed", "Its conversation is missing."),
              );
            }, context);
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
          const { after } = task.input;
          if (after !== undefined) {
            await waitWhile(async () => {
              let waiting = false;
              await runtime.commit(async (tx) => {
                waiting = await undelivered(tx, conversationId, after);
                return undefined;
              }, context);
              return waiting;
            });
          }
          let cancelled = false;
          await runtime.commit(async (tx) => {
            const { agents } = await tx.doc(AgentsDoc, runtime.conversationId);
            const agent = agents.find((entry) => entry.name === name);
            cancelled =
              agent !== undefined &&
              isCancelled(agent, task.id) &&
              (await undelivered(tx, conversationId, task.id));
            return cancelled ? reportNext(null) : undefined;
          }, context);
          if (cancelled) return;
          const submission = await child.submit(
            instructionDraft(task.id, task.input),
            context,
          );
          if (
            task.input.interrupt === true &&
            (await submission.status(context)).status === "queued"
          ) {
            await abortRunningTools(runtime, conversationId, deps, context);
          }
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
                  requestId: `agent-notice:${String(task.id)}`,
                  whenBusy: BACKGROUND_INPUT_WHEN_BUSY,
                },
                context,
              );
            }
          }
          await runtime.commit(async (tx) => {
            if (settled.status === "unanswered") {
              if (settled.reason === "aborted") return reportNext(null);
              const failure = failureText(
                deps.redactor,
                settled.reason,
                settled.detail,
              );
              const state = await tx.doc(AgentsDoc, runtime.conversationId);
              const agent = state.agents.find((entry) => entry.name === name);
              if (agent === undefined) {
                return reportNext(formatReport(name, "failed", failure));
              }
              if (await superseded(tx, agent, task.id)) {
                agent.unreported ??= { failure };
                return reportNext(null);
              }
              const earlier = await takeUnreported(tx, agent, deps.redactor);
              await markReporting(tx, agent, task.id);
              return reportNext(
                formatReport(
                  name,
                  "failed",
                  earlier === undefined || earlier === failure
                    ? failure
                    : `${failure}\n\nIts result from before the interrupt, not reported until now:\n${earlier}`,
                ),
              );
            }
            if (settled.type !== "input") return reportNext(null);
            const state = await tx.doc(AgentsDoc, runtime.conversationId);
            const agent = state.agents.find((entry) => entry.name === name);
            if (agent === undefined) return reportNext(null);
            if (agent.reportedAnswers.includes(settled.answer)) {
              return reportNext(null);
            }
            if (await superseded(tx, agent, task.id)) {
              agent.unreported = { answer: settled.answer };
              return reportNext(null);
            }
            agent.reportedAnswers.push(settled.answer);
            delete agent.unreported;
            await markReporting(tx, agent, task.id);
            return reportNext(
              formatReport(
                name,
                "finished",
                await answerReport(tx, settled.answer, deps.redactor),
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
                requestId: reportRequestId(task.id),
                whenBusy: BACKGROUND_INPUT_WHEN_BUSY,
                entry: {
                  kind: AGENT_REPORT_KIND,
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
                { agent: task.input.name, reason: settled.reason },
                "The assistant did not handle an agent report",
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
        await runtime.commit(async (tx) => {
          await endReport(tx, runtime.conversationId, task.id);
          return terminal({ status: "completed", result: null });
        }, context);
      },
    },
    abort: (task, runtime, context) =>
      runtime.commit(async (tx) => {
        await endReport(tx, runtime.conversationId, task.id);
        return terminal({ status: "aborted" });
      }, context),
  });
}

function reportNext(report: string | null) {
  return {
    status: "running",
    checkpoint: { phase: "report", report },
  } as const;
}

function reportRequestId(reporter: TaskId): string {
  return `agent-report:${String(reporter)}`;
}

async function markReporting(tx: Tx, agent: AgentRecord, reporter: TaskId) {
  agent.waitingReports = [
    ...(agent.waitingReports ?? []),
    {
      reporter,
      threadId: await threadNow(tx, agent),
      title: agentTitle(agent),
      startedAt: agent.workStartedAt ?? Date.now(),
    },
  ];
}

async function endReport(
  tx: Tx,
  conversationId: ConversationId,
  reporter: TaskId,
) {
  const { agents } = await tx.doc(AgentsDoc, conversationId);
  for (const agent of agents) {
    const waiting = agent.waitingReports;
    if (waiting?.some((report) => report.reporter === reporter) === true) {
      agent.waitingReports = waiting.filter(
        (report) => report.reporter !== reporter,
      );
    }
  }
}

async function markAnsweredReports(
  tx: Tx,
  conversationId: ConversationId,
  threadId: string,
) {
  const { agents } = await tx.doc(AgentsDoc, conversationId);
  const waiting = agents.flatMap((agent) => agent.waitingReports ?? []);
  for (const report of waiting) {
    if (report.threadId !== threadId) continue;
    if (await reportRead(tx, conversationId, report)) report.answered = true;
  }
}

async function reportRead(
  tx: Tx,
  conversationId: ConversationId,
  report: WaitingReport,
): Promise<boolean> {
  const submission = await tx.submissionByRequest(
    conversationId,
    reportRequestId(report.reporter),
  );
  return submission?.status === "placed";
}

async function handledReport(
  tx: Tx,
  conversationId: ConversationId,
  agent: AgentRecord,
): Promise<WaitingReport | undefined> {
  for (const report of (agent.waitingReports ?? []).toReversed()) {
    if (await reportRead(tx, conversationId, report)) return report;
  }
  return undefined;
}

function withReportReplies<T extends ToolRegistration>(
  tool: T,
  { onChange, logger }: Pick<AgentToolDeps, "onChange" | "logger">,
): T {
  return {
    ...tool,
    async execute(args, api, context) {
      const result = await tool.execute(args, api, context);
      const { thread } = args as { thread?: unknown };
      if (result.isError === true || typeof thread !== "string") return result;
      try {
        await api.commit(
          (tx) =>
            markAnsweredReports(tx, api.conversationId, thread.toLowerCase()),
          context,
        );
        onChange?.();
      } catch {
        logger.warn("Could not update the live status after a reply");
      }
      return result;
    },
  };
}

function instructionRequestId(reporter: TaskId): string {
  return `agent:${String(reporter)}`;
}

function instructionDraft(
  reporter: TaskId,
  input: ReporterInput,
): InputSubmissionDraft {
  const requestId = instructionRequestId(reporter);
  if (input.interrupt !== true) {
    return {
      type: "input",
      content: input.instruction,
      requestId,
      whenBusy: "steer",
    };
  }
  return {
    type: "input",
    content: `${INTERRUPT_TAG} The assistant stopped your running tool calls, if any. Their results show the output so far. Continue the task with the new instructions below. Your report must cover the whole task, because the assistant does not see your earlier answers to it:\n\n${input.instruction}`,
    requestId,
    whenBusy: "steer",
    entry: { kind: AGENT_INTERRUPT_KIND, data: { name: input.name } },
  };
}

export const MAIN_BROWSER_SESSION = "main";
const SUBAGENT_SESSION_PREFIX = "subagent-";

function agentInstructions(name: string): string {
  return [
    `You are the agent "${name}". Your browser session is ${name}.`,
    "Work on the task until it is done, then answer with a plain-text report for the assistant: what you did, the result, and the paths of files you made on the machine.",
    "If you cannot finish, say what is missing and what you tried.",
  ].join("\n");
}

function subagentInstructions(name: string, conversationId: number): string {
  return [
    `You are the subagent "${name}" of an agent. Your browser session is ${SUBAGENT_SESSION_PREFIX}${String(conversationId)}.`,
    "Work on the task until it is done, then answer with a plain-text report for the agent: what you did, the result, and the paths of files you made on the machine.",
    "If you cannot finish, say what is missing and what you tried.",
  ].join("\n");
}

export function createAgentsExtension(deps: AgentToolDeps) {
  const reporter = createReporter(deps);
  const inTurn = createTurns();

  const tool = defineTool({
    name: "agent",
    description: `Manage background agents that work in parallel with you. Actions: start (name, tier, title, thread, message: the task, optional oneOff), send (name, thread, message: new instructions that the agent reads after its current tool calls, optional tier and title; also resumes a finished or cancelled agent), interrupt (name, thread, message, optional title: stops the agent's running tool calls at once and gives it new instructions; it keeps its context and continues the same task), thread (name, thread: changes the thread of its current work, without new instructions), cancel (name: stops its work and running commands; it stays idle until send), status (name, or all agents without one, newest use first; shows the live status of working agents), peek (name, optional count and before: its latest tool calls and the start of the answer it is writing). Starting returns at once. A report arrives as an input with an <${AGENT_REPORT_TAG}> block when an agent finishes or fails; the user does not see it. An agent remembers its earlier work.`,
    parameters: Type.Object({
      action: Type.Union([
        Type.Literal("start"),
        Type.Literal("send"),
        Type.Literal("interrupt"),
        Type.Literal("thread"),
        Type.Literal("cancel"),
        Type.Literal("status"),
        Type.Literal("peek"),
      ]),
      name: Type.Optional(
        Type.String({
          pattern: AGENT_NAME_PATTERN.source,
          description:
            "Short lowercase name with dashes, unique among your agents, such as email-triage.",
        }),
      ),
      tier: Type.Optional(
        Type.Union(
          ModelTier.options.map((tier) => Type.Literal(tier)),
          {
            description:
              "Model tier. Required for start; send can change it. Change it only when the work needs another tier: a new model loses the agent's prompt cache. small: bulk or mechanical work such as triage, extraction and reformatting. medium: normal work, your own tier. large: debugging, finding the cause of a problem, decisions with consequences, or a second opinion. A tier that the user did not set up uses the medium model. See /app/docs/features/agents.md.",
          },
        ),
      ),
      oneOff: Type.Optional(
        Type.Boolean({
          description:
            "For start: true for a single job that no later work builds on, such as reviewing a document or a second opinion. One-off agents are not in the agents section; status lists them, and send still works.",
        }),
      ),
      title: Type.Optional(
        Type.String({
          minLength: 1,
          maxLength: TITLE_MAX_LENGTH,
          description:
            "For start, send and interrupt: a short label of the task, such as Comparing flights to Tokyo. The user sees it while the agent works. send and interrupt keep the current title without one.",
        }),
      ),
      thread: Type.Optional(
        Type.String({
          minLength: 1,
          description: `Required for start, send, interrupt and thread. ${AGENT_THREAD_DESCRIPTION} It decides only where the user sees the agent's live status.`,
        }),
      ),
      message: Type.Optional(
        Type.String({ minLength: 1, maxLength: INSTRUCTION_MAX_LENGTH }),
      ),
      count: Type.Optional(
        Type.Integer({
          minimum: 1,
          maximum: PEEK_MAX_COUNT,
          description: `For peek: how many tool calls, default ${String(PEEK_DEFAULT_COUNT)}.`,
        }),
      ),
      before: Type.Optional(
        Type.String({
          pattern: CALL_REF_PATTERN.source,
          description:
            "For peek: a call reference from an earlier peek, such as 812.0. Lists the calls before it.",
        }),
      ),
    }),
    execute: async (args, api, context) => {
      const { action, name, tier, oneOff, message, count, before } = args;
      const title =
        args.title === undefined
          ? undefined
          : deps.redactor.redact(args.title).replaceAll(/\s+/gu, " ").trim();
      if (
        title !== undefined &&
        action !== "start" &&
        action !== "send" &&
        action !== "interrupt"
      ) {
        return failure("Only start, send and interrupt take a title.");
      }
      if (title === "") return failure("The title is empty.");
      if (
        args.thread !== undefined &&
        action !== "start" &&
        action !== "send" &&
        action !== "interrupt" &&
        action !== "thread"
      ) {
        return failure("Only start, send, interrupt and thread take a thread.");
      }
      if (tier !== undefined && action !== "start" && action !== "send") {
        return failure("Only start and send take a tier.");
      }
      if (oneOff !== undefined && action !== "start") {
        return failure("Only start takes oneOff.");
      }
      if ((count !== undefined || before !== undefined) && action !== "peek") {
        return failure("Only peek takes count and before.");
      }
      const registry = (await api.snapshot(
        AgentsDoc,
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
            name === undefined ? "No agents." : `No agent named ${name}.`,
          );
        }
        const lines = await Promise.all(
          byNewestUse(agents).map(async (agent) => {
            const state = await agentStatus(api, agent.conversationId, context);
            const live =
              state === "working" && agent.oneOff !== true
                ? describeLive(await liveStatus(api, agent, context))
                : "";
            const thread =
              state === "working"
                ? `. Thread: ${describeThread(await api.commit((tx) => threadNow(tx, agent), context), deps.threads.label)}`
                : "";
            return `${describeRecord(agent)}: ${state}${live}${thread}${describeUse(agent)}`;
          }),
        );
        return text(lines.join("\n"));
      }

      if (name === undefined) return failure(`${action} needs a name.`);
      if (
        name === MAIN_BROWSER_SESSION ||
        name.startsWith(SUBAGENT_SESSION_PREFIX)
      ) {
        return failure(`${name} is reserved. Choose another name.`);
      }
      const existing = registry.agents.find((agent) => agent.name === name);

      if (action === "peek") {
        if (existing === undefined) return failure(`No agent named ${name}.`);
        return text(
          await peekAgent(
            api,
            deps.redactor,
            existing,
            { count: count ?? PEEK_DEFAULT_COUNT, before },
            context,
          ),
        );
      }

      if (action === "cancel") {
        if (existing === undefined) {
          return failure(`No agent named ${name}.`);
        }
        const { conversationId } = existing;
        const last = await api.commit(async (tx) => {
          const state = await tx.doc(AgentsDoc, api.conversationId);
          const agent = state.agents.find((entry) => entry.name === name);
          if (agent?.lastReporter === undefined) return undefined;
          agent.cancelledThrough = agent.lastReporter;
          return agent.lastReporter;
        }, context);
        if (last !== undefined) {
          await waitWhile(() =>
            api.commit((tx) => undelivered(tx, conversationId, last), context),
          );
        }
        const child = await api.conversation(conversationId, context);
        await child?.abort(context);
        const earlier = await api.commit(async (tx) => {
          const state = await tx.doc(AgentsDoc, api.conversationId);
          const agent = state.agents.find((entry) => entry.name === name);
          return agent === undefined
            ? undefined
            : takeUnreported(tx, agent, deps.redactor);
        }, context);
        return text(
          `Cancelled the work of ${name}. Use send to give it new instructions.${earlier === undefined ? "" : `\n\nIts result from before the interrupt, not reported until now:\n${earlier}`}`,
        );
      }

      if (action === "thread" && message !== undefined) {
        return failure(
          "thread takes no message. Use send or interrupt for new instructions.",
        );
      }
      if (message === undefined && action !== "thread") {
        return failure(`${action} needs a message.`);
      }
      if (action !== "start" && existing === undefined) {
        return failure(`No agent named ${name}. Use start.`);
      }
      const needsThread = `${action} needs a thread. ${AGENT_THREAD_DESCRIPTION}`;
      if (
        args.thread === undefined &&
        (action === "start" || action === "thread")
      ) {
        return failure(needsThread);
      }
      const threadId =
        args.thread === undefined
          ? null
          : parseAgentThread(args.thread, deps.threads.exists);
      if (threadId === undefined) return failure(AGENT_THREAD_NOT_FOUND_TEXT);
      if (message === undefined) {
        await api.commit(async (tx) => {
          const state = await tx.doc(AgentsDoc, api.conversationId);
          const agent = state.agents.find((entry) => entry.name === name);
          if (agent === undefined) return;
          const previous = await threadNow(tx, agent);
          agent.threadId = threadId;
          delete agent.threadUntil;
          if (
            agent.lastReporter !== undefined &&
            (await delivering(tx, agent.lastReporter))
          ) {
            return;
          }
          for (const report of agent.waitingReports ?? []) {
            if (report.threadId === previous) report.threadId = threadId;
          }
        }, context);
        deps.onChange?.();
        return text(
          `The thread of ${name} is now: ${describeThread(threadId, deps.threads.label)}.`,
        );
      }
      const interrupting =
        action === "interrupt" && existing !== undefined
          ? await describeInterrupted(api, deps.redactor, existing, context)
          : undefined;

      const outcome = await api.commit(async (tx) => {
        const state = await tx.doc(AgentsDoc, api.conversationId);
        let agent = state.agents.find((entry) => entry.name === name);
        const handled =
          agent === undefined || threadId !== null
            ? undefined
            : await handledReport(tx, api.conversationId, agent);
        if (args.thread === undefined && handled === undefined) {
          return "noThread" as const;
        }
        const pending =
          agent?.lastReporter !== undefined &&
          (await undelivered(tx, agent.conversationId, agent.lastReporter))
            ? agent.lastReporter
            : undefined;
        const interrupts =
          action === "interrupt" &&
          (interrupting?.working === true || pending !== undefined);
        if (action === "start") {
          if (tier === undefined) return "noTier" as const;
          if (agent !== undefined) return "taken" as const;
          const anchor = await tx.createTask(AgentAnchor, null, {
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
            instructions: agentInstructions(name),
          });
          agent = {
            name,
            conversationId: child.id,
            tier,
            ...(oneOff === true ? { oneOff: true } : {}),
            firstTask: firstLine(deps.redactor.redact(message)),
            ...(title === undefined ? {} : { title }),
            threadId,
            lastSentAt: Date.now(),
            workStartedAt: Date.now(),
            reportedAnswers: [],
          };
          state.agents.push(agent);
          agent = state.agents.find((entry) => entry.name === name);
        } else if (agent !== undefined) {
          if (tier !== undefined) agent.tier = tier;
          if (title !== undefined) agent.title = title;
          await setWorkThread(tx, agent, threadId, handled?.threadId ?? null);
          if (
            agent.lastReporter === undefined ||
            !(await delivering(tx, agent.lastReporter))
          ) {
            agent.workStartedAt = Date.now();
          }
          agent.lastSentAt = Date.now();
        }
        if (agent === undefined) return "missing" as const;
        const reporterId = await tx.createTask(
          reporter,
          {
            name,
            conversationId: agent.conversationId,
            instruction: message,
            ...(interrupts ? { interrupt: true } : {}),
            ...(pending === undefined ? {} : { after: pending }),
          },
          { ownership: { kind: "conversation" }, background: true },
        );
        agent.lastReporter = reporterId;
        if (interrupts) agent.interruptedBy = reporterId;
        return {
          status: interrupts && pending !== undefined ? "pending" : "ok",
          kept: threadId === null ? (agent.threadId ?? null) : null,
          untilFinished: agent.threadUntil !== undefined,
        } as const;
      }, context);
      if (typeof outcome !== "string") deps.onChange?.();
      const status = typeof outcome === "string" ? outcome : outcome.status;
      const kept =
        typeof outcome === "string" || outcome.kept === null
          ? ""
          : outcome.untilFinished
            ? ` Its current work stays in the thread ${describeThread(outcome.kept, deps.threads.label)} until it finishes; use the thread action to change it now.`
            : ` Its work stays in the thread ${describeThread(outcome.kept, deps.threads.label)}, as its report; use the thread action to change it.`;

      switch (status) {
        case "noTier":
          return failure("start needs a tier.");
        case "noThread":
          return failure(needsThread);
        case "taken":
          return failure(
            `An agent named ${name} already exists. Use send, or choose another name.`,
          );
        case "missing":
          return failure(`No agent named ${name}. Use start.`);
        case "pending":
          return text(
            `Interrupted ${name}. ${interrupting?.working === true ? `${interrupting.text} ` : ""}It had not read its latest instructions yet; it gets them together with these. Its report arrives when it finishes and covers the whole task.${kept}`,
          );
        case "ok":
          if (interrupting !== undefined) {
            return text(
              `Interrupted ${name}. ${interrupting.text} Its report arrives when it finishes and covers the whole task.${kept}`,
            );
          }
          return text(
            action === "start"
              ? `Started ${name}. Its report arrives when it finishes.`
              : `Sent to ${name}. Its report arrives when it finishes.${kept}`,
          );
      }
    },
  });

  return defineExtension({
    name: AGENTS_EXTENSION_NAME,
    sections: [
      section("agents", async (input, context) => {
        const registry = await input.read.snapshot(
          AgentsDoc,
          input.conversationId,
          context,
        );
        return describeAgents(registry?.agents ?? []);
      }),
    ],
    tools: [
      defineTool({
        ...tool,
        execute: (args, api, context) => {
          const run = () => tool.execute(args, api, context);
          return args.name === undefined ||
            args.action === "status" ||
            args.action === "peek"
            ? run()
            : inTurn(args.name, run);
        },
      }),
    ],
    tasks: [AgentAnchor, reporter],
    wraps: [
      {
        kind: "tool",
        tool: REPLY_TOOL_NAME,
        wrap: (wrapped) => withReportReplies(wrapped, deps),
      },
    ],
  });
}

export function createSubagentRunExtension(deps: AgentsDeps) {
  const tool = defineTool({
    name: RUN_SUBAGENT_TOOL_NAME,
    description:
      "Run a subagent and wait for its report, which comes back as this tool's result. Use it for a separate job inside your task, such as a cold read of a document, a review or a second opinion. A new name starts a subagent with only the task you give it; a known name continues that subagent with its earlier work. Subagents share your machine and cannot start subagents.",
    parameters: Type.Object({
      name: Type.String({
        pattern: AGENT_NAME_PATTERN.source,
        description:
          "Short lowercase name with dashes, unique among your subagents, such as cold-read.",
      }),
      message: Type.String({
        minLength: 1,
        maxLength: INSTRUCTION_MAX_LENGTH,
        description: "The task for a new subagent, or new instructions.",
      }),
      tier: Type.Optional(
        Type.Union(
          ModelTier.options.map((tier) => Type.Literal(tier)),
          {
            description:
              "Model tier. Required for a new subagent; a known subagent keeps its tier unless you change it. Change it only when the work needs another tier: a new model loses the subagent's prompt cache. small: bulk or mechanical work. medium: normal work. large: debugging, finding the cause of a problem, decisions with consequences, or a second opinion.",
          },
        ),
      ),
    }),
    replay: "safe",
    execute: async (args, api, context) => {
      const { name, message, tier } = args;
      const requestId = `subagent-run:${String(api.taskId)}`;
      const outcome = await api.commit(async (tx) => {
        const state = await tx.doc(AgentsDoc, api.conversationId);
        let agent = state.agents.find((entry) => entry.name === name);
        if (agent === undefined) {
          if (tier === undefined) return { status: "noTier" } as const;
          const anchor = await tx.createTask(AgentAnchor, null, {
            ownership: { kind: "conversation" },
            background: true,
          });
          const child = await tx.createConversation({
            ownership: { kind: "task", taskId: anchor },
          });
          await configure(tx, child.id, {
            extensions: {
              remove: [
                ...EXCLUDED_EXTENSIONS,
                SUBAGENT_RUN_EXTENSION_NAME,
                LIVE_STATUS_EXTENSION_NAME,
              ].map((excluded) => ({ name: excluded })),
            },
            instructions: subagentInstructions(name, child.id),
          });
          agent = {
            name,
            conversationId: child.id,
            tier,
            firstTask: firstLine(message),
            lastSentAt: Date.now(),
            activeTask: api.taskId,
            reportedAnswers: [],
          };
          state.agents.push(agent);
        } else if (agent.activeTask !== api.taskId) {
          if (
            agent.activeTask !== undefined &&
            (await taskLive(tx, agent.activeTask))
          ) {
            return { status: "busy" } as const;
          }
          if (tier !== undefined) agent.tier = tier;
          agent.lastSentAt = Date.now();
          agent.activeTask = api.taskId;
        }
        await useTierModel(tx, api.conversationId, agent.conversationId, name);
        return { status: "ok", conversationId: agent.conversationId } as const;
      }, context);
      if (outcome.status === "noTier") {
        return failure(
          `A new subagent needs a tier. ${name} does not exist yet.`,
        );
      }
      if (outcome.status === "busy") {
        return failure(`${name} is still working on another call.`);
      }

      const release = deps.hold();
      try {
        const child = await api.conversation(outcome.conversationId, context);
        if (child === undefined) {
          return failure(`The conversation of ${name} is missing.`);
        }
        const settled = await (
          await child.submit(
            { type: "input", content: message, requestId, whenBusy: "steer" },
            context,
          )
        )
          .wait(context)
          .catch((error: unknown) => {
            if (context.abortSignal?.aborted === true) {
              deps
                .abortConversation?.(outcome.conversationId)
                .catch((abortError: unknown) => {
                  deps.logger.warn(
                    { subagent: name, err: abortError },
                    "Could not stop a subagent",
                  );
                });
            }
            throw error;
          });
        if (settled.status === "unanswered") {
          if (settled.reason === "aborted") {
            return failure(`The work of ${name} was cancelled.`);
          }
          return failure(
            `${name} failed. ${failureText(deps.redactor, settled.reason, settled.detail)}`,
          );
        }
        if (settled.type !== "input") return failure(`${name} gave no report.`);
        const answer = await api.commit(async (tx) => {
          const entry = await tx.entry(AssistantEntry, settled.answer);
          const reply = entry?.model?.[0] as AssistantMessage | undefined;
          return reply === undefined ? "" : answerText(reply);
        }, context);
        return text(
          formatReport(
            name,
            "finished",
            deps.redactor.redact(answer === "" ? "(no text)" : answer),
          ),
        );
      } finally {
        release();
        await api
          .commit(async (tx) => {
            const state = await tx.doc(AgentsDoc, api.conversationId);
            const agent = state.agents.find((entry) => entry.name === name);
            if (agent?.activeTask === api.taskId) delete agent.activeTask;
          }, BACKGROUND_CONTEXT)
          .catch(() => undefined);
      }
    },
  });

  return defineExtension({
    name: SUBAGENT_RUN_EXTENSION_NAME,
    tools: [tool],
  });
}

async function abortRunningTools(
  reader: DocumentReader,
  conversationId: ConversationId,
  deps: ReporterDeps,
  context: Context,
) {
  const live = await reader.snapshot(LiveDoc, conversationId, context);
  const running = (live?.tools ?? []).flatMap((slot) =>
    slot.taskId !== undefined && slot.status !== "done" ? [slot.taskId] : [],
  );
  await Promise.all(
    running.map((taskId) =>
      deps.abortTask(taskId).catch((error: unknown) => {
        deps.logger.warn(
          { taskId, err: error },
          "Could not stop a tool call of an interrupted agent",
        );
      }),
    ),
  );
}

export function createInterruptExtension() {
  return defineExtension({
    name: INTERRUPT_EXTENSION_NAME,
    hooks: [
      hook(ToolTask, {
        beforeTool: async (_call, api, context) => {
          const inbox = await api.snapshot(
            InboxDoc,
            api.conversationId,
            context,
          );
          const interrupted = (inbox?.items ?? []).some(
            (item) =>
              item.mode === "steer" &&
              item.entry?.kind === AGENT_INTERRUPT_KIND,
          );
          return interrupted
            ? {
                block:
                  "the assistant interrupted your work. Read its new instructions.",
              }
            : undefined;
        },
      }),
    ],
  });
}

type PeekCall = {
  ref: string;
  entryId: number;
  callId: string;
  name: string;
  args: string;
};

type ResultInfo = {
  durationMs?: number;
  isError: boolean;
  stopped: "aborted" | "blocked" | undefined;
  byTaskId?: TaskId;
};

function resultInfo(entry: EntryRecord): ResultInfo | undefined {
  const message = entry.model?.[0];
  if (message?.role !== "toolResult") return undefined;
  const data = entry.data as
    | { diagnostics?: { code?: string }[] }
    | null
    | undefined;
  return {
    ...(message.durationMs === undefined
      ? {}
      : { durationMs: message.durationMs }),
    isError: message.isError,
    stopped: (data?.diagnostics ?? [])
      .map((diagnostic) => diagnostic.code)
      .find((code) => code === "aborted" || code === "blocked"),
    ...(entry.byTaskId === undefined ? {} : { byTaskId: entry.byTaskId }),
  };
}

async function stoppedState(
  api: ToolExecutionApi,
  result: ResultInfo,
  context: Context,
): Promise<string> {
  if (result.stopped === "blocked") return "skipped, not started";
  const task =
    result.byTaskId === undefined
      ? undefined
      : await api.getTask(result.byTaskId, context);
  if (task?.kind !== ToolTask.definition.name || task.startedAt === undefined) {
    return "skipped, not started";
  }
  return task.endedAt === undefined
    ? "stopped"
    : `stopped after ${formatElapsed(task.endedAt - task.startedAt)}`;
}

async function delivering(tx: Tx, reporter: TaskId): Promise<boolean> {
  const task = await tx.task(reporter);
  if (
    task === undefined ||
    task.state.status === "terminal" ||
    task.state.status === "completing"
  ) {
    return false;
  }
  return (task.state.checkpoint as ReporterState).phase === "deliver";
}

async function threadNow(
  tx: Tx,
  agent: AgentRecord,
): Promise<ThreadRef | null> {
  const held =
    agent.threadUntil !== undefined &&
    (await delivering(tx, agent.threadUntil));
  return currentThread(agent, () => held);
}

async function setWorkThread(
  tx: Tx,
  agent: AgentRecord,
  threadId: ThreadRef | null,
  reportThreadId: ThreadRef | null,
) {
  const { lastReporter } = agent;
  const current = await threadNow(tx, agent);
  if (
    threadId === null &&
    lastReporter !== undefined &&
    current !== null &&
    current !== reportThreadId &&
    (await delivering(tx, lastReporter))
  ) {
    agent.threadUntil ??= lastReporter;
    return;
  }
  agent.threadId = threadId ?? reportThreadId;
  delete agent.threadUntil;
}

function describeThread(
  threadId: string | null,
  label: (id: string) => string,
): string {
  if (threadId === null) return NO_THREAD;
  return threadId === MAIN_THREAD ? MAIN_THREAD : label(threadId);
}

async function undelivered(
  tx: Tx,
  conversationId: ConversationId,
  reporter: TaskId,
): Promise<boolean> {
  const submission = await tx.submissionByRequest(
    conversationId,
    instructionRequestId(reporter),
  );
  return submission === undefined && (await delivering(tx, reporter));
}

async function waitWhile(check: () => Promise<boolean>) {
  while (await check()) {
    await new Promise((resolve) => setTimeout(resolve, DELIVERY_POLL_MS));
  }
}

function isCancelled(agent: AgentRecord, reporter: TaskId): boolean {
  return (
    agent.cancelledThrough !== undefined && agent.cancelledThrough >= reporter
  );
}

async function superseded(
  tx: Tx,
  agent: AgentRecord,
  reporter: TaskId,
): Promise<boolean> {
  const interrupt = agent.interruptedBy;
  return (
    interrupt !== undefined &&
    interrupt > reporter &&
    !isCancelled(agent, interrupt) &&
    (await delivering(tx, interrupt))
  );
}

async function answerReport(
  tx: Tx,
  answer: EntryId,
  redactor: Pick<Redactor, "redact">,
): Promise<string> {
  const entry = await tx.entry(AssistantEntry, answer);
  const message = entry?.model?.[0] as AssistantMessage | undefined;
  const text = message === undefined ? "" : answerText(message);
  return redactor.redact(text === "" ? "(no text)" : text);
}

async function takeUnreported(
  tx: Tx,
  agent: AgentRecord,
  redactor: Pick<Redactor, "redact">,
): Promise<string | undefined> {
  const { unreported } = agent;
  if (unreported === undefined) return undefined;
  delete agent.unreported;
  if ("failure" in unreported) return unreported.failure;
  const { answer } = unreported;
  agent.reportedAnswers.push(answer);
  return answerReport(tx, answer, redactor);
}

function createTurns() {
  const last = new Map<string, Promise<unknown>>();
  return async <T>(name: string, run: () => Promise<T>): Promise<T> => {
    const turn = (last.get(name) ?? Promise.resolve()).then(run, run);
    last.set(name, turn);
    try {
      return await turn;
    } finally {
      if (last.get(name) === turn) last.delete(name);
    }
  };
}

async function describeInterrupted(
  api: ToolExecutionApi,
  redactor: Pick<Redactor, "redact">,
  agent: AgentRecord,
  context: Context,
): Promise<{ working: boolean; text: string }> {
  const status = await liveStatus(api, agent, context);
  const live = await api.snapshot(LiveDoc, agent.conversationId, context);
  if (live?.run === undefined) {
    return {
      working: false,
      text: "It was idle, so nothing was running; it got the instructions as with send.",
    };
  }
  const slots = (live.tools ?? []).filter((slot) => slot.status !== "done");
  const calls = await Promise.all(
    slots.map(async (slot) => {
      const task =
        slot.taskId === undefined
          ? undefined
          : await api.getTask(slot.taskId, context);
      const input = task?.input as
        | { kind?: string; assistant?: EntryId }
        | undefined;
      const args =
        input?.assistant === undefined
          ? ""
          : await callArguments(
              api,
              redactor,
              input.assistant,
              slot.callId,
              context,
            );
      const ran =
        task?.startedAt === undefined
          ? "had not started"
          : `ran for ${formatElapsed(Date.now() - task.startedAt)}`;
      return `${[slot.name, args].filter(Boolean).join(" ")} (${ran})`;
    }),
  );
  const step = status === undefined ? undefined : currentStep(status);
  const parts = [
    ...(step === undefined ? [] : [`Its step was: ${step}.`]),
    calls.length === 0
      ? "No tool call was running."
      : `Stopped: ${calls.join("; ")}.`,
    ...(live.generation === undefined || calls.length > 0
      ? []
      : [
          "It was writing an answer; it finishes that answer, and the tool calls it asks for are skipped.",
        ]),
  ];
  return { working: true, text: parts.join(" ") };
}

async function callArguments(
  api: ToolExecutionApi,
  redactor: Pick<Redactor, "redact">,
  assistant: EntryId,
  callId: string,
  context: Context,
): Promise<string> {
  const entry = await api.commit((tx) => tx.entry(assistant), context);
  const message = entry?.model?.[0];
  if (message?.role !== "assistant") return "";
  const found = message.content.find(
    (part) => part.type === "toolCall" && part.id === callId,
  );
  return found?.type === "toolCall"
    ? shortArguments(redactor, found.arguments as JsonValue)
    : "";
}

function shortArguments(
  redactor: Pick<Redactor, "redact">,
  args: JsonValue,
): string {
  const json = redactor.redact(
    JSON.stringify(redactJson(redactor, args)) ?? "",
  );
  return json.length > PEEK_ARGUMENTS_MAX_LENGTH
    ? `${json.slice(0, PEEK_ARGUMENTS_MAX_LENGTH)}…`
    : json;
}

function formatElapsed(ms: number): string {
  const seconds = Math.max(0, Math.round(ms / 1000));
  if (seconds < 60) return `${String(seconds)} s`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${String(minutes)} min ${String(seconds % 60)} s`;
  return `${String(Math.floor(minutes / 60))} h ${String(minutes % 60)} min`;
}

async function peekAgent(
  api: ToolExecutionApi,
  redactor: Pick<Redactor, "redact" | "redactPartial">,
  agent: AgentRecord,
  options: { count: number; before: string | undefined },
  context: Context,
): Promise<string> {
  const conversationId = agent.conversationId;
  const live = await api.snapshot(LiveDoc, conversationId, context);
  const runningSlots = new Map(
    (live?.tools ?? [])
      .filter((slot) => slot.status !== "done")
      .map((slot) => [slot.callId, slot.taskId] as const),
  );
  const [beforeEntry, beforeIndex] =
    options.before === undefined
      ? [undefined, undefined]
      : options.before.split(".").map(Number);
  const calls: PeekCall[] = [];
  const results = new Map<string, ResultInfo>();
  let more = false;
  let cursor: Parameters<Tx["scanEntries"]>[2];
  scan: for (;;) {
    const page = await api.commit(
      (tx) =>
        tx.scanEntries(
          {
            conversationId,
            order: "descending",
            ...(beforeEntry === undefined
              ? {}
              : { maxEntryId: beforeEntry as EntryId }),
          },
          PEEK_SCAN_PAGE,
          cursor,
        ),
      context,
    );
    for (const entry of page.items) {
      const message = entry.model?.[0];
      if (message?.role === "toolResult") {
        const info = resultInfo(entry);
        if (info !== undefined) results.set(message.toolCallId, info);
        continue;
      }
      if (message?.role !== "assistant") continue;
      const toolCalls = message.content.flatMap((part, index) =>
        part.type === "toolCall" ? [{ part, index }] : [],
      );
      for (const { part, index } of toolCalls.reverse()) {
        if (
          beforeIndex !== undefined &&
          Number(entry.id) === beforeEntry &&
          index >= beforeIndex
        ) {
          continue;
        }
        if (calls.length === options.count) {
          more = true;
          break scan;
        }
        calls.push({
          ref: `${String(entry.id)}.${String(index)}`,
          entryId: Number(entry.id),
          callId: part.id,
          name: part.name,
          args: shortArguments(redactor, part.arguments as JsonValue),
        });
      }
    }
    if (page.next === undefined) break;
    cursor = page.next;
  }
  await findMissingResults(api, conversationId, calls, results, context);
  const lines = await Promise.all(
    calls.map(async (call) => {
      const { callId } = call;
      const result = results.get(callId);
      let state: string;
      if (result !== undefined) {
        state =
          result.stopped !== undefined
            ? await stoppedState(api, result, context)
            : [
                result.durationMs === undefined
                  ? "done"
                  : formatElapsed(result.durationMs),
                ...(result.isError ? ["error"] : []),
              ].join(", ");
      } else if (runningSlots.has(callId)) {
        const taskId = runningSlots.get(callId);
        const task =
          taskId === undefined ? undefined : await api.getTask(taskId, context);
        state =
          task?.startedAt === undefined
            ? "waiting to start"
            : `running for ${formatElapsed(Date.now() - task.startedAt)}`;
      } else {
        state = "no result";
      }
      return `- ${call.ref} ${[call.name, call.args].filter(Boolean).join(" ")} · ${state}`;
    }),
  );
  const partial =
    options.before === undefined
      ? partialAnswer(redactor, live?.generation?.message)
      : "";
  const header =
    calls.length === 0
      ? options.before === undefined
        ? `${agent.name} has made no tool calls.`
        : `${agent.name} has no tool calls before ${options.before}.`
      : `Tool calls of ${agent.name}, newest first:`;
  return [
    header,
    ...lines,
    ...(more && calls.length > 0
      ? [`Older calls: peek with before ${calls.at(-1)?.ref ?? ""}.`]
      : []),
    ...(partial === "" ? [] : [`Answer in progress: ${partial}`]),
  ].join("\n");
}

async function findMissingResults(
  api: ToolExecutionApi,
  conversationId: ConversationId,
  calls: readonly PeekCall[],
  results: Map<string, ResultInfo>,
  context: Context,
) {
  const missing = calls.filter((call) => !results.has(call.callId));
  const entries = [...new Set(missing.map((call) => call.entryId))];
  for (const entryId of entries) {
    const page = await api.commit(
      (tx) =>
        tx.scanEntries(
          {
            conversationId,
            order: "ascending",
            minEntryId: (entryId + 1) as EntryId,
          },
          PEEK_SCAN_PAGE,
        ),
      context,
    );
    for (const entry of page.items) {
      const message = entry.model?.[0];
      if (message?.role === "assistant") break;
      if (message?.role !== "toolResult") continue;
      const info = resultInfo(entry);
      if (info !== undefined) results.set(message.toolCallId, info);
    }
  }
}

export function partialAnswer(
  redactor: Pick<Redactor, "redactPartial">,
  message: unknown,
): string {
  const content = (message as { content?: unknown } | undefined)?.content;
  if (!Array.isArray(content)) return "";
  const joined = redactor.redactPartial(
    content
      .flatMap((part: { type?: string; text?: string }) =>
        part.type === "text" && typeof part.text === "string"
          ? [part.text]
          : [],
      )
      .join("")
      .trim(),
  );
  return joined.length > PEEK_ANSWER_MAX_LENGTH
    ? `${joined.slice(0, PEEK_ANSWER_MAX_LENGTH)}…`
    : joined;
}

async function taskLive(tx: Tx, taskId: TaskId): Promise<boolean> {
  const task = await tx.task(taskId);
  return (
    task !== undefined &&
    task.state.status !== "terminal" &&
    task.state.status !== "completing"
  );
}

export function describeAgents(agents: readonly AgentRecord[]): string {
  const topics = agents.filter((agent) => agent.oneOff !== true);
  const listed = topics.slice(-AGENTS_SECTION_MAX);
  if (listed.length === 0) return "You have no agents.";
  return [
    "Your agents, oldest first. Give follow-up work on an agent's topic to it with send. status shows what each one does and whether it works.",
    ...(listed.length < topics.length
      ? [
          `${String(topics.length - listed.length)} older agents are not listed; status lists all.`,
        ]
      : []),
    ...listed.map((agent) => `- ${agent.name} (${recordTier(agent)})`),
  ].join("\n");
}

function describeRecord(agent: AgentRecord): string {
  return agent.oneOff === true
    ? `${agent.name} (${recordTier(agent)}, one-off)`
    : `${agent.name} (${recordTier(agent)})`;
}

function liveStatus(
  reader: DocumentReader,
  agent: AgentRecord,
  context: Context,
): Promise<LiveStatus | undefined> {
  return readLiveStatus(
    reader,
    { ...agent, title: agentTitle(agent) },
    context,
  );
}

function describeLive(status: LiveStatus | undefined): string {
  if (status === undefined) return "";
  const now = Date.now();
  const step = currentStep(status) ?? "";
  const earlier = status.steps.slice(0, -1).reverse();
  return [
    `. Working on "${status.title}" for ${formatElapsed(now - status.startedAt)}`,
    `. Step: ${step === "" ? "none yet" : step} (for ${formatElapsed(now - status.stepStartedAt)})`,
    ...(earlier.length === 0 ? [] : [`. Before: ${earlier.join("; ")}`]),
  ].join("");
}

function currentStep(status: LiveStatus): string | undefined {
  const detail = status.detail === null ? "" : describeDetail(status.detail);
  const step = [status.steps.at(-1), detail].filter(Boolean).join(" · ");
  return step === "" ? undefined : step;
}

function describeDetail(detail: NonNullable<LiveStatus["detail"]>): string {
  const many = detail.count > 1;
  const domains =
    detail.domains.length === 0 ? "" : ` (${detail.domains.join(", ")})`;
  switch (detail.kind) {
    case "search":
      return many ? `searching ${String(detail.count)} times` : "searching";
    case "fetch":
      return `${many ? `reading ${String(detail.count)} pages` : "reading a page"}${domains}`;
    case "browser":
      return `using the browser${domains}`;
    case "command":
      return many
        ? `running ${String(detail.count)} commands`
        : "running a command";
    case "read":
      return many ? `reading ${String(detail.count)} files` : "reading a file";
    case "edit":
      return many ? `editing ${String(detail.count)} files` : "editing a file";
    case "subagent":
      return `asking the subagent ${detail.name ?? "(unnamed)"}`;
    case "notes":
      return "checking notes";
    case "other":
      return "working";
  }
}

function describeUse(agent: AgentRecord): string {
  const parts = [
    ...(agent.lastSentAt === undefined
      ? []
      : [`Last task ${formatLocalTime(new Date(agent.lastSentAt))}.`]),
    ...(agent.firstTask === undefined
      ? []
      : [`First task: ${agent.firstTask}`]),
  ];
  return parts.length === 0 ? "" : `. ${parts.join(" ")}`;
}

function byNewestUse(agents: readonly AgentRecord[]): AgentRecord[] {
  return agents
    .map((agent, index) => ({ agent, index }))
    .sort(
      (a, b) =>
        (b.agent.lastSentAt ?? Number.NEGATIVE_INFINITY) -
          (a.agent.lastSentAt ?? Number.NEGATIVE_INFINITY) || b.index - a.index,
    )
    .map(({ agent }) => agent);
}

function firstLine(message: string): string {
  const line = message.trim().split("\n")[0]?.trim() ?? "";
  return line.length > FIRST_TASK_MAX_LENGTH
    ? `${line.slice(0, FIRST_TASK_MAX_LENGTH)}…`
    : line;
}

async function agentStatus(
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
    new RegExp(`<(/?${AGENT_REPORT_TAG})`, "gi"),
    "&lt;$1",
  );
  return `<${AGENT_REPORT_TAG} name="${name}" status="${status}">\n${escaped}\n</${AGENT_REPORT_TAG}>`;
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
