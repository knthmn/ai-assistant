import type { ConnectionProvider } from "@/definitions/connection.defn";
import { gmailWatches } from "@/server/watches/gmail";
import type { WatchProvider } from "@/server/watches/provider";

export const watchProviders: Record<ConnectionProvider, WatchProvider> = {
  google: gmailWatches,
};
