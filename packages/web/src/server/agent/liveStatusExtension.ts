import type { Context } from "@earendil-works/chord/context";
import type { Draft } from "@earendil-works/chord/delta";
import {
  type ConversationId,
  defineDoc,
  defineExtension,
  type DocumentReader,
  type Extension,
  LiveDoc,
  section,
  type TaskGraph,
  type SubmissionId,
  type ToolRegistration,
  type Wrap,
} from "@earendil-works/pi-durable";
import { Type } from "typebox";

import {
  AGENT_DETAIL_DOMAINS_MAX,
  AGENT_STEPS_SHOWN,
  type AgentDetailDto,
  type AgentDetailKind,
  type AgentLiveStatusDto,
} from "@/definitions/agentStatus.defn";
import type { AgentRecord } from "@/server/agent/agentRegistry";
import { CONVERSATION_TASK_KINDS } from "@/server/agent/agentState";
import type { Redactor } from "@/server/agent/redaction";

export const LIVE_STATUS_EXTENSION_NAME = "live-status";
export const STEP_FIELD = "step";
export const STEP_MAX_LENGTH = 80;
export const TITLE_MAX_LENGTH = 80;
const URL_PATTERN = /https?:\/\/[^\s'"<>()[\]{}|;,`]+/giu;
const TRAILING_PUNCTUATION = /[.,:;!?]+$/u;
const COUNTED_CALLS_MAX = 20;
const BROWSER_COMMAND = /\bagent-browser\b/u;

type StoredStep = { text: string; at: number };

export type LiveStatusState = {
  run?: string;
  startedAt?: number;
  steps: StoredStep[];
  detail?: AgentDetailDto;
  detailAt?: number;
  counted?: string[];
};

export const LiveStatusDoc = defineDoc<LiveStatusState>({
  kind: "agent.live-status",
  version: 1,
  scope: "conversation",
  history: "latest",
  fork: "initial",
  checkpointWhen: () => false,
  initial: () => ({ steps: [] }),
});

type ToolCallSummary = {
  kind: AgentDetailKind;
  domains: string[];
  name: string | null;
};

function hostOf(url: string): string | undefined {
  try {
    const host = new URL(url.replace(TRAILING_PUNCTUATION, "")).hostname
      .toLowerCase()
      .replace(/^www\./u, "");
    return host === "" ? undefined : host;
  } catch {
    return undefined;
  }
}

function domainsIn(text: string): string[] {
  const found: string[] = [];
  for (const match of text.matchAll(URL_PATTERN)) {
    const host = hostOf(match[0]);
    if (host !== undefined && !found.includes(host)) found.push(host);
  }
  return found;
}

function stringArg(args: Record<string, unknown>, key: string): string {
  const value = args[key];
  return typeof value === "string" ? value : "";
}

export function summarizeToolCall(
  tool: string,
  args: Record<string, unknown>,
): ToolCallSummary {
  const none = { domains: [], name: null };
  switch (tool) {
    case "web_search":
      return { kind: "search", ...none };
    case "web_fetch":
      return {
        kind: "fetch",
        domains: domainsIn(stringArg(args, "url")),
        name: null,
      };
    case "bash": {
      const command = stringArg(args, "command");
      if (BROWSER_COMMAND.test(command)) {
        return { kind: "browser", domains: domainsIn(command), name: null };
      }
      return { kind: "command", ...none };
    }
    case "read":
      return { kind: "read", ...none };
    case "write":
    case "edit":
      return { kind: "edit", ...none };
    case "run_subagent":
      return {
        kind: "subagent",
        domains: [],
        name: stringArg(args, "name") || null,
      };
    case "memory_search":
    case "memory_add_note":
    case "memory_update":
    case "memory_delete":
    case "history_search":
      return { kind: "notes", ...none };
    default:
      return { kind: "other", ...none };
  }
}

function mergeDomains(previous: readonly string[], added: readonly string[]) {
  const merged = [...previous];
  for (const domain of added) {
    if (!merged.includes(domain)) merged.push(domain);
  }
  return merged.slice(-AGENT_DETAIL_DOMAINS_MAX);
}

export function normalizeStep(step: unknown): string | undefined {
  if (typeof step !== "string") return undefined;
  const flat = step.replaceAll(/\s+/gu, " ").trim();
  if (flat === "") return undefined;
  return Array.from(flat).slice(0, STEP_MAX_LENGTH).join("");
}

export function applyToolCall(
  state: Draft<LiveStatusState>,
  call: {
    run: string | undefined;
    tool: string;
    args: Record<string, unknown>;
    step: string | undefined;
    now: number;
    callId?: string;
    redact?: (text: string) => string;
  },
) {
  if (call.callId !== undefined && state.counted?.includes(call.callId)) {
    return;
  }
  if (state.run !== call.run || state.startedAt === undefined) {
    if (call.run === undefined) delete state.run;
    else state.run = call.run;
    state.startedAt = call.now;
    state.steps = [];
    delete state.detail;
    delete state.detailAt;
    delete state.counted;
  }
  const current = state.steps.at(-1);
  const step = call.step;
  const newStep = step !== undefined && step !== current?.text;
  if (newStep) {
    state.steps.push({ text: step, at: call.now });
    if (state.steps.length > AGENT_STEPS_SHOWN) {
      state.steps.splice(0, state.steps.length - AGENT_STEPS_SHOWN);
    }
  }
  const raw = summarizeToolCall(call.tool, call.args);
  const redact = call.redact;
  const summary =
    redact === undefined
      ? raw
      : {
          ...raw,
          domains: raw.domains.map(redact),
          name: raw.name === null ? null : redact(raw.name),
        };
  const previous = state.detail;
  if (
    !newStep &&
    previous !== undefined &&
    previous.kind === summary.kind &&
    previous.name === summary.name
  ) {
    previous.count += 1;
    previous.domains = mergeDomains(previous.domains, summary.domains);
  } else {
    state.detail = {
      kind: summary.kind,
      count: 1,
      domains: summary.domains.slice(-AGENT_DETAIL_DOMAINS_MAX),
      name: summary.name,
    };
  }
  state.detailAt = call.now;
  if (call.callId !== undefined) {
    const counted = [...(state.counted ?? []), call.callId];
    state.counted = counted.slice(-COUNTED_CALLS_MAX);
  }
}

const STEP_DESCRIPTION = `Optional. Your current step for the user, at most ${String(STEP_MAX_LENGTH)} characters. See live_status.`;

export function withStepField<T extends ToolRegistration>(
  tool: T,
  deps: { redactor: Pick<Redactor, "redact">; onChange: () => void },
): T {
  const parameters = tool.parameters as T["parameters"] & {
    properties?: Record<string, unknown>;
  };
  if (parameters.properties === undefined) return tool;
  if (STEP_FIELD in parameters.properties) return tool;
  const prepare = tool.prepareArguments?.bind(tool);
  return {
    ...tool,
    parameters: {
      ...parameters,
      properties: {
        ...parameters.properties,
        [STEP_FIELD]: Type.Optional(
          Type.String({ description: STEP_DESCRIPTION }),
        ),
      },
    },
    ...(prepare === undefined
      ? {}
      : {
          prepareArguments: (args: unknown) => {
            if (typeof args !== "object" || args === null) return prepare(args);
            const { [STEP_FIELD]: step, ...rest } = args as Record<
              string,
              unknown
            >;
            const prepared = prepare(rest) as Record<string, unknown>;
            return step === undefined
              ? prepared
              : { ...prepared, [STEP_FIELD]: step };
          },
        }),
    async execute(args, api, context) {
      const { [STEP_FIELD]: rawStep, ...rest } = args as Record<
        string,
        unknown
      >;
      const step =
        typeof rawStep === "string"
          ? normalizeStep(deps.redactor.redact(rawStep))
          : undefined;
      try {
        await api.commit(async (tx) => {
          const live = await tx.doc(LiveDoc, api.conversationId);
          const state = await tx.doc(LiveStatusDoc, api.conversationId);
          applyToolCall(state, {
            run: runKey(live.run?.inputs),
            tool: tool.name,
            args: rest,
            step,
            now: Date.now(),
            callId: `${String(api.taskId)}:${api.callId}`,
            redact: (text) => deps.redactor.redact(text),
          });
        }, context);
        deps.onChange();
      } catch (error) {
        if (context.abortSignal?.aborted === true) throw error;
      }
      return tool.execute(rest, api, context);
    },
  };
}

const STATUS_GUIDE = [
  `The user sees a live status of your work: your task's title, your recent steps, and what your tool calls do. Set the step with the optional ${STEP_FIELD} field of any tool call.`,
  `- Set ${STEP_FIELD} when you start a new action that the user cares about, such as "Searching flight sites" or "Checking prices on Skyscanner". It names the higher-level action, not the single call. Keep the same text for all calls of that action, or leave it out until the action changes.`,
  "- Write it in the user's language, without file paths, commands or secret values.",
].join("\n");

export function createLiveStatusExtension(deps: {
  toolNames: readonly string[];
  redactor: Pick<Redactor, "redact">;
  onChange: () => void;
}): Extension {
  return defineExtension({
    name: LIVE_STATUS_EXTENSION_NAME,
    sections: [section("live_status", () => STATUS_GUIDE)],
    wraps: [...new Set(deps.toolNames)].map((name): Wrap => ({
      kind: "tool",
      tool: name,
      wrap: (tool: ToolRegistration) => withStepField(tool, deps),
    })),
  });
}

export function runKey(
  inputs: readonly SubmissionId[] | undefined,
): string | undefined {
  const first = inputs?.[0];
  return first === undefined ? undefined : String(first);
}

export function workingConversations(graph: TaskGraph): Set<ConversationId> {
  const working = new Set<ConversationId>();
  for (const node of Object.values(graph.tasks)) {
    if (CONVERSATION_TASK_KINDS.has(node.kind)) {
      working.add(node.conversationId);
    }
  }
  return working;
}

export function agentTitle(
  agent: AgentRecord,
  redact: (text: string) => string = (text) => text,
): string {
  return redact(agent.title ?? agent.firstTask ?? agent.name);
}

export function buildLiveStatus(
  agent: AgentRecord,
  run: string | undefined,
  state: Readonly<LiveStatusState> | undefined,
  now: number,
  redact?: (text: string) => string,
): AgentLiveStatusDto {
  const current =
    state !== undefined &&
    state.startedAt !== undefined &&
    (run === undefined || state.run === run);
  const startedAt = current
    ? (state.startedAt ?? now)
    : (agent.lastSentAt ?? now);
  const steps = current ? state.steps : [];
  const lastStep = steps.at(-1);
  return {
    name: agent.name,
    threadId: agent.threadId ?? null,
    title: agentTitle(agent, redact),
    steps: steps.map((step) => step.text),
    detail: current ? (state.detail ?? null) : null,
    startedAt: new Date(startedAt),
    stepStartedAt: new Date(lastStep?.at ?? startedAt),
  };
}

export async function readLiveStatuses(
  reader: DocumentReader,
  agents: readonly AgentRecord[],
  graph: TaskGraph,
  context: Context,
  options: { now?: number; redact?: (text: string) => string } = {},
): Promise<AgentLiveStatusDto[]> {
  const now = options.now ?? Date.now();
  const working = workingConversations(graph);
  const statuses: AgentLiveStatusDto[] = [];
  for (const agent of agents) {
    if (!working.has(agent.conversationId)) continue;
    const live = await reader.snapshot(LiveDoc, agent.conversationId, context);
    const state = await reader.snapshot(
      LiveStatusDoc,
      agent.conversationId,
      context,
    );
    statuses.push(
      buildLiveStatus(
        agent,
        runKey(live?.run?.inputs),
        state,
        now,
        options.redact,
      ),
    );
  }
  return statuses;
}
