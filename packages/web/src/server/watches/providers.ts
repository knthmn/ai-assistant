import type { ConnectionProvider } from "@/definitions/connection.defn";
import { gmailWatches } from "@/server/watches/gmail";
import type { WatchProvider } from "@/server/watches/provider";

import { outlookWatches } from "./outlook";

export const watchProviders: Partial<
  Record<ConnectionProvider, WatchProvider>
> = {
  google: gmailWatches,
  outlook: outlookWatches,
};
