import { createContext, use } from "react";

import type { AgentLiveStatusDto } from "@/definitions/agentStatus.defn";
import {
  type AgentStatus,
  IDLE_AGENT_STATUS,
} from "@/definitions/message.defn";

export const StreamContext = createContext<{
  status: AgentStatus;
  agents: AgentLiveStatusDto[];
  mainUnread: boolean;
  mainReadUpToId: string | null | undefined;
  readFresh: boolean;
  failedMessageId: string | undefined;
}>({
  status: IDLE_AGENT_STATUS,
  agents: [],
  mainUnread: false,
  mainReadUpToId: undefined,
  readFresh: false,
  failedMessageId: undefined,
});

export function useStreamState() {
  return use(StreamContext);
}
