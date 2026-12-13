import * as z from "zod";

export const AGENT_STEPS_SHOWN = 3;
export const AGENT_DETAIL_DOMAINS_MAX = 3;

export const agentDetailKinds = [
  "search",
  "fetch",
  "browser",
  "command",
  "read",
  "edit",
  "subagent",
  "notes",
  "other",
] as const;

export const AgentDetailKind = z.enum(agentDetailKinds);
export type AgentDetailKind = z.infer<typeof AgentDetailKind>;

export const AgentDetailDto = z.object({
  kind: AgentDetailKind,
  count: z.number().int().positive(),
  domains: z.array(z.string()),
  name: z.string().nullable(),
});
export type AgentDetailDto = z.infer<typeof AgentDetailDto>;

export const AgentLiveStatusDto = z.object({
  name: z.string(),
  threadId: z.uuid().nullable(),
  title: z.string(),
  steps: z.array(z.string()),
  detail: AgentDetailDto.nullable(),
  startedAt: z.date(),
  stepStartedAt: z.date(),
});
export type AgentLiveStatusDto = z.infer<typeof AgentLiveStatusDto>;
