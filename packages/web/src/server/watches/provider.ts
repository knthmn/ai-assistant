import type { ApiService } from "@/definitions/connection.defn";
import type { MailFilters } from "@/definitions/watch.defn";
import type { ProviderRequest } from "@/server/connections/clients/contracts";
import type { MailSummary } from "@/server/database/watch.schema";

export type ActiveWatch = {
  id: string;
  filters: MailFilters;
  since: Date;
  startPosition: string;
  account: string;
  readAt: (time: number) => boolean;
  pending: (key: string) => boolean;
};
export type WatchStep = {
  position: string;
  final: boolean;
  missedUntil?: Date;
  appearances: {
    watchId: string;
    key: string;
    pending: boolean;
    mail: MailSummary | null;
  }[];
  missingFolder: string[];
};
export class PositionExpiredError extends Error {}

export type WatchProvider = {
  service: ApiService;
  position(request: ProviderRequest): Promise<string>;
  folder(
    request: ProviderRequest,
    name: string,
  ): Promise<{ id: string; name: string }>;
  changes(
    request: ProviderRequest,
    position: string,
    watches: readonly ActiveWatch[],
  ): AsyncGenerator<
    WatchStep | { failed: string[]; error: unknown; operation: string }
  >;
};
