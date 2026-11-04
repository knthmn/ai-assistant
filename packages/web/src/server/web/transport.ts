import type { PublicHttp } from "@/server/web/publicHttp";
import type { searchWeb } from "@/server/web/search";

export type WebTransport = {
  search: typeof searchWeb;
  fetch: PublicHttp;
};
