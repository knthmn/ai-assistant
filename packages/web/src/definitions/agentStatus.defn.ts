import * as z from "zod";

import { ThreadRef } from "@/definitions/thread.defn";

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

export const AgentDetailDto = z.object({
  kind: z.enum(agentDetailKinds),
  count: z.number().int().positive(),
  domains: z.array(z.string()),
  name: z.string().nullable(),
});
export type AgentDetailDto = z.infer<typeof AgentDetailDto>;

export const AgentLiveStatusDto = z.object({
  id: z.string(),
  name: z.string(),
  chat: ThreadRef.nullable(),
  title: z.string(),
  step: z.string().nullable(),
  detail: AgentDetailDto.nullable(),
  startedAt: z.date(),
  reporting: z.boolean(),
});
export type AgentLiveStatusDto = z.infer<typeof AgentLiveStatusDto>;
