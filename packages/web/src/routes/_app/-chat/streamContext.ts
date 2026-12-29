import { createContext, use } from "react";

export const StreamContext = createContext<{
  mainUnread: boolean;
  mainReadUpToId: string | null | undefined;
  readFresh: boolean;
  failedMessageId: string | undefined;
}>({
  mainUnread: false,
  mainReadUpToId: undefined,
  readFresh: false,
  failedMessageId: undefined,
});

export function useStreamState() {
  return use(StreamContext);
}
