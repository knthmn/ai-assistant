import { err, ok, type Result } from "neverthrow";

import type { Cradle } from "@/server/cradle";
import { WebError, type WebErrorCode } from "@/server/web/errors";
import { extractPage, type PageResult } from "@/server/web/extractPage";
import type { SearchResult } from "@/server/web/search";

export type WebFailure = {
  type: WebErrorCode;
  data: { message: string };
};

export type FetchedPage = PageResult & { requestedUrl: string };

export class WebService {
  constructor(private deps: Cradle) {}

  public async search(
    input: { query: string; max_results?: number },
    signal?: AbortSignal,
  ): Promise<Result<SearchResult, WebFailure>> {
    signal?.throwIfAborted();
    const credentials = this.deps.webSettings.getCredentials();
    if (credentials.isErr()) {
      return err({
        type: "UPSTREAM_FAILED",
        data: {
          message:
            "Web search settings could not be read. Check Settings and try again.",
        },
      });
    }
    try {
      return ok(
        await this.deps.webTransport.search(input, credentials.value, signal),
      );
    } catch (error) {
      return err(failure(error, signal));
    }
  }

  public async fetch(
    url: string,
    signal?: AbortSignal,
  ): Promise<Result<FetchedPage, WebFailure>> {
    signal?.throwIfAborted();
    try {
      const downloaded = await this.deps.webTransport.fetch(url, { signal });
      signal?.throwIfAborted();
      return ok({ ...extractPage(downloaded), requestedUrl: url });
    } catch (error) {
      return err(failure(error, signal));
    }
  }
}

function failure(error: unknown, signal: AbortSignal | undefined): WebFailure {
  signal?.throwIfAborted();
  if (error instanceof WebError) {
    return { type: error.code, data: { message: error.message } };
  }
  return {
    type: "UPSTREAM_FAILED",
    data: { message: "The web request failed. Try again later." },
  };
}
