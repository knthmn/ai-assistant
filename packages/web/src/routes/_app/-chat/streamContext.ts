import { createContext, use } from "react";

export const StreamContext = createContext<{
  working: boolean;
  failedMessageId: string | undefined;
}>({ working: false, failedMessageId: undefined });

export function useStreamState() {
  return use(StreamContext);
}
