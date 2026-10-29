import { createContext, use } from "react";

import {
  type AgentStatus,
  IDLE_AGENT_STATUS,
} from "@/definitions/message.defn";

export const StreamContext = createContext<{
  status: AgentStatus;
  mainUnread: boolean;
  failedMessageId: string | undefined;
}>({
  status: IDLE_AGENT_STATUS,
  mainUnread: false,
  failedMessageId: undefined,
});

export function useStreamState() {
  return use(StreamContext);
}
