import { createContext, use } from "react";

import type { ActivityConnection } from "./useActivityStream";

export const ActivityConnectionContext = createContext<ActivityConnection>({
  lost: false,
  heardAt: undefined,
  reconnect: () => undefined,
});

export function useActivityConnection(): ActivityConnection {
  return use(ActivityConnectionContext);
}
