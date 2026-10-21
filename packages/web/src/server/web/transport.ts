import type { PublicPage } from "@/server/web/publicHttp";
import type { searchWeb } from "@/server/web/search";

export type WebTransport = {
  search: typeof searchWeb;
  fetch: (url: string, signal?: AbortSignal) => Promise<PublicPage>;
};
