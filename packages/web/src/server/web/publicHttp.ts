import type { LookupFunction } from "node:net";
import { types } from "node:util";

import { Agent, fetch as httpFetch, type Dispatcher } from "undici";

import {
  createDestinationGuard,
  createPinnedLookup,
  untilAborted,
  type Resolve,
} from "@/server/net/publicDestination";
import { WebError } from "@/server/web/errors";

export const MAX_BODY_BYTES = 2 * 1024 * 1024;
export const FETCH_TIMEOUT_MS = 20_000;
const REDIRECTS = new Set([301, 302, 303, 307, 308]);

type Response = Pick<
  Awaited<ReturnType<typeof httpFetch>>,
  "status" | "headers" | "body"
>;
type Request = (
  url: URL,
  options: {
    dispatcher: Dispatcher;
    signal: AbortSignal;
    redirect: "manual";
    headers: Record<string, string>;
  },
) => Promise<Response>;

export type PublicPage = {
  url: string;
  body: Uint8Array;
  contentType: string;
  inputTruncated: boolean;
};

export type PublicFetchOptions = {
  signal?: AbortSignal | undefined;
  maxBytes?: number;
  oversize?: "truncate" | "reject";
  accept?: string;
  userAgent?: string;
  acceptContentType?: (mediaType: string) => boolean;
  allowUrl?: (url: URL) => boolean;
};

export type PublicHttp = (
  url: string,
  options?: PublicFetchOptions,
) => Promise<PublicPage>;

const DEFAULT_ACCEPT =
  "text/html, application/xhtml+xml, text/plain, application/json, text/*;q=0.8";
export const PUBLIC_HTTP_USER_AGENT = "AI-Assistant/1.0";

function blocked(): never {
  throw new WebError(
    "BLOCKED_URL",
    "This URL is not a public web destination. App and private network addresses cannot be fetched.",
  );
}

async function boundedBody(
  body: Response["body"],
  signal: AbortSignal,
  limit: { maxBytes: number; oversize: "truncate" | "reject" },
): Promise<{ body: Uint8Array; inputTruncated: boolean }> {
  if (body === null) return { body: new Uint8Array(), inputTruncated: false };
  const reader = body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const next = await untilAborted(reader.read(), signal);
      if (next.done) {
        return { body: Buffer.concat(chunks, size), inputTruncated: false };
      }
      const remaining = limit.maxBytes - size;
      const chunk: unknown = next.value;
      if (!types.isUint8Array(chunk)) {
        throw new WebError(
          "INVALID_RESPONSE",
          "The page response is not a byte stream.",
        );
      }
      if (chunk.byteLength > remaining && limit.oversize === "reject") {
        throw new WebError(
          "UNSUPPORTED_CONTENT",
          "The response is larger than the size limit.",
        );
      }
      chunks.push(chunk.subarray(0, remaining));
      size += Math.min(chunk.byteLength, remaining);
      if (chunk.byteLength > remaining) {
        await reader.cancel();
        return { body: Buffer.concat(chunks, size), inputTruncated: true };
      }
    }
  } finally {
    await reader.cancel().catch(() => undefined);
    reader.releaseLock();
  }
}

export function mediaTypeOf(contentType: string): string {
  return contentType.split(";")[0]?.trim().toLowerCase() ?? "";
}

export function createPublicHttp(options: {
  origin: string;
  resolve?: Resolve;
  interfaceAddresses?: () => string[];
  request?: Request;
  createDispatcher?: (lookup: LookupFunction) => Dispatcher;
  timeoutMs?: number;
}): PublicHttp {
  const guard = createDestinationGuard(options);
  const request: Request =
    options.request ?? ((url, init) => httpFetch(url, init));

  return async (rawUrl, fetchOptions = {}) => {
    const callerSignal = fetchOptions.signal;
    callerSignal?.throwIfAborted();
    const deadline = AbortSignal.timeout(options.timeoutMs ?? FETCH_TIMEOUT_MS);
    const signal =
      callerSignal === undefined
        ? deadline
        : AbortSignal.any([callerSignal, deadline]);
    try {
      const denied = guard.deniedAddresses();
      let url: URL;
      try {
        url = new URL(rawUrl);
      } catch {
        blocked();
      }
      const visited = new Set<string>();
      for (let hop = 0; hop <= 5; hop++) {
        if (
          !["http:", "https:"].includes(url.protocol) ||
          guard.hostBlocked(url) ||
          fetchOptions.allowUrl?.(url) === false
        )
          blocked();
        url.hash = "";
        if (visited.has(url.href)) {
          throw new WebError(
            "UPSTREAM_FAILED",
            "The page has a redirect loop.",
          );
        }
        visited.add(url.href);
        const resolved = await guard.publicAddresses(url, denied, signal);
        if (resolved === null) blocked();
        const pinned = createPinnedLookup(resolved);
        const dispatcher =
          options.createDispatcher?.(pinned) ??
          new Agent({ connect: { lookup: pinned } });
        try {
          const response = await untilAborted(
            request(url, {
              dispatcher,
              signal,
              redirect: "manual",
              headers: {
                "User-Agent": fetchOptions.userAgent ?? PUBLIC_HTTP_USER_AGENT,
                Accept: fetchOptions.accept ?? DEFAULT_ACCEPT,
              },
            }),
            signal,
          );
          if (REDIRECTS.has(response.status)) {
            await response.body?.cancel();
            const location = response.headers.get("location");
            if (location === null || hop === 5) {
              throw new WebError(
                "UPSTREAM_FAILED",
                "The page has too many redirects or no redirect destination.",
              );
            }
            try {
              url = new URL(location, url);
            } catch {
              blocked();
            }
            continue;
          }
          if (response.status < 200 || response.status >= 300) {
            await response.body?.cancel();
            throw new WebError(
              "UPSTREAM_FAILED",
              "The web server did not return a successful page response.",
            );
          }
          const contentType = response.headers.get("content-type") ?? "";
          const accepted = fetchOptions.acceptContentType;
          if (accepted !== undefined && !accepted(mediaTypeOf(contentType))) {
            await response.body?.cancel();
            throw new WebError(
              "UNSUPPORTED_CONTENT",
              "The response content type is not supported.",
            );
          }
          return {
            url: url.href,
            contentType,
            ...(await boundedBody(response.body, signal, {
              maxBytes: fetchOptions.maxBytes ?? MAX_BODY_BYTES,
              oversize: fetchOptions.oversize ?? "truncate",
            })),
          };
        } finally {
          await dispatcher.destroy();
        }
      }
      throw new WebError("UPSTREAM_FAILED", "The page has too many redirects.");
    } catch (error) {
      callerSignal?.throwIfAborted();
      if (deadline.aborted)
        throw new WebError(
          "TIMEOUT",
          "The page request timed out. Try again later.",
        );
      if (error instanceof WebError) throw error;
      throw new WebError(
        "UPSTREAM_FAILED",
        "The page could not be downloaded. Try another public URL.",
      );
    }
  };
}
