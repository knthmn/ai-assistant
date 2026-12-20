import type { Context, JsonValue } from "@earendil-works/chord";
import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import { type AssistantMessage, Type } from "@earendil-works/pi-ai";
import {
  AgentDoc,
  AssistantEntry,
  type ConversationId,
  configure,
  defineExtension,
  defineTask,
  defineTool,
  type DocumentReader,
  section,
  InboxDoc,
  LiveDoc,
  type TaskId,
  type ToolExecutionResult,
  type Tx,
} from "@earendil-works/pi-durable";
import type { Logger } from "pino";

import { ModelTier } from "@/definitions/models.defn";
import { MAIN_THREAD, normalizeThreadTitle } from "@/definitions/thread.defn";
import { ACTIVITY_EXTENSION_NAME } from "@/server/agent/activityExtension";
import { failedReplyNotice } from "@/server/agent/agentHarness";
import { type AgentRecord, AgentsDoc } from "@/server/agent/agentRegistry";
import {
  ASSISTANT_EXTENSION_NAME,
  answerText,
} from "@/server/agent/assistantExtension";
import { formatLocalTime } from "@/server/agent/formatLocalTime";
import { KEEP_AWAKE_EXTENSION_NAME } from "@/server/agent/keepAwakeExtension";
import {
  LIVE_STATUS_EXTENSION_NAME,
  TITLE_MAX_LENGTH,
} from "@/server/agent/liveStatusExtension";
import { type Redactor, redactJson } from "@/server/agent/redaction";
import { THREAD_NOT_FOUND_TEXT } from "@/server/agent/threadLabel";
import { THREADS_EXTENSION_NAME } from "@/server/agent/threadsExtension";
import { TIMERS_EXTENSION_NAME } from "@/server/agent/timersExtension";
import { WEBHOOKS_EXTENSION_NAME } from "@/server/agent/webhookExtension";
import { tierModel } from "@/server/models/tiers";

const AGENTS_EXTENSION_NAME = "agents";
export const SUBAGENT_RUN_EXTENSION_NAME = "subagent-run";
export const RUN_SUBAGENT_TOOL_NAME = "run_subagent";
export const AGENT_REPORT_KIND = "agent.report";
const AGENT_NAME_PATTERN = /^[a-z0-9][a-z0-9-]{0,39}$/;
const INSTRUCTION_MAX_LENGTH = 20_000;
const FAILURE_DETAIL_MAX_LENGTH = 1000;
const FIRST_TASK_MAX_LENGTH = 120;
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
};

type ReporterState =
  | { phase: "deliver" }
  | { phase: "report"; report: string | null };

type AgentsDeps = {
  hold: () => () => void;
  threads?: {
    exists: (id: string) => boolean;
    label: (id: string | null) => string;
  };
  onChange?: () => void;
  abortConversation?: (id: ConversationId) => Promise<void>;
  redactor: Pick<Redactor, "redact">;
  logger: Pick<Logger, "warn">;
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

function createReporter(deps: AgentsDeps) {
  return defineTask<ReporterInput, ReporterState, null>({
    name: "agent.reporter",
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
              requestId: `agent:${String(task.id)}`,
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
                  requestId: `agent-notice:${String(task.id)}`,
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
            const state = await tx.doc(AgentsDoc, runtime.conversationId);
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
                requestId: `agent-report:${String(task.id)}`,
                whenBusy: "followUp",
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

export function createAgentsExtension(deps: AgentsDeps) {
  const reporter = createReporter(deps);

  const tool = defineTool({
    name: "agent",
    description: `Manage background agents that work in parallel with you. Actions: start (name, tier, title, thread, message: the task, optional oneOff), send (name, message: new instructions, optional tier, title and thread; also resumes a finished or cancelled agent, and changes the current work of a working one), thread (name, thread: change where its live status shows, without new work), cancel (name: stops its current work and running commands), status (name, or all agents without one, newest use first). Starting returns at once. A report arrives as an input with an <${AGENT_REPORT_TAG}> block when an agent finishes or fails; the user does not see it. An agent remembers its earlier work.`,
    parameters: Type.Object({
      action: Type.Union([
        Type.Literal("start"),
        Type.Literal("send"),
        Type.Literal("thread"),
        Type.Literal("cancel"),
        Type.Literal("status"),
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
            "For start and send: a short label of the task for the user, such as Comparing flights to Tokyo. The user sees it in the agent's live status. send keeps the current title without one.",
        }),
      ),
      thread: Type.Optional(
        Type.String({
          minLength: 1,
          description: `For start, send and thread: "${MAIN_THREAD}" or the ID of the thread whose topic the work belongs to. The agent's live status shows in that thread; "${MAIN_THREAD}" shows it in the chat header. send keeps the current thread without one.`,
        }),
      ),
      message: Type.Optional(
        Type.String({ minLength: 1, maxLength: INSTRUCTION_MAX_LENGTH }),
      ),
    }),
    execute: async (args, api, context) => {
      const { action, name, tier, oneOff, message } = args;
      const title =
        args.title === undefined
          ? undefined
          : normalizeThreadTitle(deps.redactor.redact(args.title));
      if (
        (title !== undefined || args.thread !== undefined) &&
        action !== "start" &&
        action !== "send" &&
        action !== "thread"
      ) {
        return failure("Only start, send and thread take a title or thread.");
      }
      if (title !== undefined && action === "thread") {
        return failure("thread changes only the thread. Use send for a title.");
      }
      if (title === "") return failure("The title is empty.");
      const threadId =
        args.thread === undefined || args.thread === MAIN_THREAD
          ? args.thread === undefined
            ? undefined
            : null
          : args.thread.toLowerCase();
      if (
        threadId !== undefined &&
        threadId !== null &&
        deps.threads?.exists(threadId) === false
      ) {
        return failure(THREAD_NOT_FOUND_TEXT);
      }
      if (tier !== undefined && action !== "start" && action !== "send") {
        return failure("Only start and send take a tier.");
      }
      if (oneOff !== undefined && action !== "start") {
        return failure("Only start takes oneOff.");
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
          byNewestUse(agents).map(
            async (agent) =>
              `${describeRecord(agent)}: ${await agentStatus(api, agent.conversationId, context)}${describeThread(agent, deps.threads?.label)}${describeUse(agent)}`,
          ),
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

      if (action === "thread") {
        if (threadId === undefined) return failure("thread needs a thread.");
        if (existing === undefined) return failure(`No agent named ${name}.`);
        await api.commit(async (tx) => {
          const state = await tx.doc(AgentsDoc, api.conversationId);
          const agent = state.agents.find((entry) => entry.name === name);
          if (agent !== undefined) agent.threadId = threadId;
        }, context);
        deps.onChange?.();
        return text(
          `Moved the live status of ${name} to ${deps.threads?.label(threadId) ?? threadId ?? MAIN_THREAD}.`,
        );
      }

      if (action === "cancel") {
        if (existing === undefined) {
          return failure(`No agent named ${name}.`);
        }
        const child = await api.conversation(existing.conversationId, context);
        await child?.abort(context);
        return text(
          `Cancelled the work of ${name}. Use send to give it new instructions.`,
        );
      }

      if (message === undefined) return failure(`${action} needs a message.`);
      if (action === "send" && existing === undefined) {
        return failure(`No agent named ${name}. Use start.`);
      }

      const outcome = await api.commit(async (tx) => {
        const state = await tx.doc(AgentsDoc, api.conversationId);
        let agent = state.agents.find((entry) => entry.name === name);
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
            firstTask: firstLine(message),
            lastSentAt: Date.now(),
            reportedAnswers: [],
            threadId: threadId ?? null,
            title: title ?? null,
          };
          state.agents.push(agent);
        } else if (agent !== undefined) {
          if (tier !== undefined) agent.tier = tier;
          if (threadId !== undefined) agent.threadId = threadId;
          if (title !== undefined) agent.title = title;
          agent.lastSentAt = Date.now();
        }
        if (agent === undefined) return "missing" as const;
        await tx.createTask(
          reporter,
          { name, conversationId: agent.conversationId, instruction: message },
          { ownership: { kind: "conversation" }, background: true },
        );
        return "ok" as const;
      }, context);

      if (outcome === "ok") deps.onChange?.();
      switch (outcome) {
        case "noTier":
          return failure("start needs a tier.");
        case "taken":
          return failure(
            `An agent named ${name} already exists. Use send, or choose another name.`,
          );
        case "missing":
          return failure(`No agent named ${name}. Use start.`);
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
    tools: [tool],
    tasks: [AgentAnchor, reporter],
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

function describeThread(
  agent: AgentRecord,
  label: ((id: string | null) => string) | undefined,
): string {
  const threadId = agent.threadId ?? null;
  return `. Thread: ${label?.(threadId) ?? threadId ?? MAIN_THREAD}`;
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
