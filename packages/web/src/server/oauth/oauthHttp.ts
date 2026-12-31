import type { LookupFunction } from "node:net";
import { types } from "node:util";

import { Agent, fetch as httpFetch, type Dispatcher } from "undici";

import {
  createDestinationGuard,
  createPinnedLookup,
  untilAborted,
  type Resolve,
} from "@/server/net/publicDestination";

const MAX_RESPONSE_BYTES = 256 * 1024;
const REDIRECTS = new Set([301, 302, 303, 307, 308]);

export type OAuthHttpInit = {
  responseLimit?: number;
  binary?: boolean;
  timeoutMs?: number;
  beforeSend?: () => void;
  method: "GET" | "POST" | "PATCH" | "PUT" | "DELETE";
  headers?: Record<string, string>;
  body?: string | Uint8Array;
  signal?: AbortSignal;
};

export type OAuthHttpResponse = {
  status: number;
  headers: Headers;
  body: unknown;
};

export type OAuthHttp = (
  url: string,
  init: OAuthHttpInit,
) => Promise<OAuthHttpResponse>;

export type OAuthProtocolErrorCode =
  | "invalid_configuration"
  | "blocked_destination"
  | "upstream_unavailable"
  | "upstream_rejected"
  | "client_rejected"
  | "secret_expired"
  | "admin_required"
  | "invalid_response"
  | "identity_invalid"
  | "reconnect_required";

export class OAuthProtocolError extends Error {
  constructor(
    readonly code: OAuthProtocolErrorCode,
    message: string,
  ) {
    super(message);
    this.name = "OAuthProtocolError";
  }
}

type RawResponse = Pick<
  Awaited<ReturnType<typeof httpFetch>>,
  "status" | "headers" | "body"
>;
type Request = (
  url: URL,
  options: {
    dispatcher: Dispatcher;
    signal: AbortSignal;
    redirect: "manual";
    method: "GET" | "POST" | "PATCH" | "PUT" | "DELETE";
    headers: Record<string, string>;
    body?: string | Uint8Array;
  },
) => Promise<RawResponse>;

function blocked(): never {
  throw new OAuthProtocolError(
    "blocked_destination",
    "The OAuth server is not a public HTTPS destination.",
  );
}

async function readBody(
  response: RawResponse,
  signal: AbortSignal,
  limit = MAX_RESPONSE_BYTES,
  binary = false,
): Promise<unknown> {
  if (response.body === null) return null;
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const next = await untilAborted(reader.read(), signal);
      if (next.done) break;
      const chunk: unknown = next.value;
      if (!types.isUint8Array(chunk) || size + chunk.byteLength > limit) {
        throw new OAuthProtocolError(
          "invalid_response",
          "The OAuth server response is invalid or too large.",
        );
      }
      chunks.push(chunk);
      size += chunk.byteLength;
    }
  } finally {
    await reader.cancel().catch(() => undefined);
    reader.releaseLock();
  }
  const bytes = Buffer.concat(chunks, size);
  if (binary && response.status >= 200 && response.status < 300) return bytes;
  const text = bytes.toString("utf8");
  if (text === "") return null;
  const contentType = response.headers.get("content-type")?.toLowerCase() ?? "";
  try {
    if (contentType.includes("application/x-www-form-urlencoded")) {
      return Object.fromEntries(new URLSearchParams(text));
    }
    return JSON.parse(text) as unknown;
  } catch {
    if (response.status < 200 || response.status >= 300) return null;
    throw new OAuthProtocolError(
      "invalid_response",
      "The OAuth server returned an invalid response.",
    );
  }
}

export function createOAuthHttp(options: {
  origin: string;
  resolve?: Resolve;
  interfaceAddresses?: () => string[];
  request?: Request;
  createDispatcher?: (lookup: LookupFunction) => Dispatcher;
  timeoutMs?: number;
}): OAuthHttp {
  const guard = createDestinationGuard(options);
  const request: Request =
    options.request ?? ((url, init) => httpFetch(url, init));

  return async (rawUrl, init) => {
    init.signal?.throwIfAborted();
    const deadline = AbortSignal.timeout(
      options.timeoutMs ?? init.timeoutMs ?? 15_000,
    );
    const signal =
      init.signal === undefined
        ? deadline
        : AbortSignal.any([init.signal, deadline]);
    let checking = false;
    try {
      let url: URL;
      try {
        url = new URL(rawUrl);
      } catch {
        blocked();
      }
      if (
        url.protocol !== "https:" ||
        // bearer:disable javascript_lang_observable_timing
        url.hash !== "" ||
        guard.hostBlocked(url)
      )
        blocked();
      const denied = guard.deniedAddresses();
      const resolved = await guard.publicAddresses(url, denied, signal);
      if (resolved === null) blocked();
      const pinned = createPinnedLookup(resolved);
      const dispatcher =
        options.createDispatcher?.(pinned) ??
        new Agent({ connect: { lookup: pinned } });
      try {
        checking = true;
        init.beforeSend?.();
        checking = false;
        const response = await untilAborted(
          request(url, {
            dispatcher,
            signal,
            redirect: "manual",
            method: init.method,
            headers: {
              Accept: "application/json, application/x-www-form-urlencoded",
              "User-Agent": "AI-Assistant/1.0",
              ...init.headers,
            },
            ...(init.body === undefined ? {} : { body: init.body }),
          }),
          signal,
        );
        if (REDIRECTS.has(response.status)) {
          await response.body?.cancel();
          throw new OAuthProtocolError(
            "upstream_rejected",
            "The OAuth server redirected a credential request.",
          );
        }
        const headers = new Headers();
        response.headers.forEach((value, name) => {
          headers.append(name, value);
        });
        return {
          status: response.status,
          headers,
          body: await readBody(
            response,
            signal,
            init.responseLimit,
            init.binary,
          ),
        };
      } finally {
        await dispatcher.destroy();
      }
    } catch (error) {
      if (checking) throw error;
      init.signal?.throwIfAborted();
      if (error instanceof OAuthProtocolError) throw error;
      if (deadline.aborted) {
        throw new OAuthProtocolError(
          "upstream_unavailable",
          "The OAuth server request timed out.",
        );
      }
      throw new OAuthProtocolError(
        "upstream_unavailable",
        "The OAuth server could not be reached.",
      );
    }
  };
}
