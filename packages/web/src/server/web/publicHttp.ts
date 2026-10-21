import { lookup, type LookupAddress } from "node:dns";
import type { LookupFunction } from "node:net";
import { networkInterfaces } from "node:os";
import { promisify, types } from "node:util";

import ipaddr from "ipaddr.js";
import { Agent, fetch as httpFetch, type Dispatcher } from "undici";

import { WebError } from "@/server/web/errors";

const resolveAll = promisify(lookup);
const MAX_BODY_BYTES = 2 * 1024 * 1024;
const REDIRECTS = new Set([301, 302, 303, 307, 308]);

type Resolve = (hostname: string) => Promise<LookupAddress[]>;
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

function hostname(url: URL): string {
  return url.hostname
    .replace(/^\[|\]$/g, "")
    .replace(/\.$/, "")
    .toLowerCase();
}

function localName(host: string): boolean {
  return (
    host === "localhost" ||
    host.endsWith(".localhost") ||
    host.endsWith(".local") ||
    (!host.includes(".") && !host.includes(":"))
  );
}

function normalizeAddress(address: string): string {
  return ipaddr.process(address).toNormalizedString();
}

function publicAddress(address: string): boolean {
  try {
    const parsed = ipaddr.process(address);
    if (parsed.range() !== "unicast") return false;
    if (parsed.kind() === "ipv6") {
      return parsed.match(ipaddr.parse("2000::"), 3);
    }
    return true;
  } catch {
    return false;
  }
}

function blocked(): never {
  throw new WebError(
    "BLOCKED_URL",
    "This URL is not a public web destination. App and private network addresses cannot be fetched.",
  );
}

export function createPinnedLookup(
  addresses: readonly LookupAddress[],
): LookupFunction {
  return (_host, options, callback) => {
    if (options.all) {
      callback(null, [...addresses]);
    } else {
      const first = addresses[0];
      if (first === undefined) {
        callback(new Error("No public address available"), "", 4);
      } else {
        callback(null, first.address, first.family);
      }
    }
  };
}

async function boundedBody(
  body: Response["body"],
  signal: AbortSignal,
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
      const remaining = MAX_BODY_BYTES - size;
      const chunk: unknown = next.value;
      if (!types.isUint8Array(chunk)) {
        throw new WebError(
          "INVALID_RESPONSE",
          "The page response is not a byte stream.",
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

async function untilAborted<T>(
  work: Promise<T>,
  signal: AbortSignal,
): Promise<T> {
  let abort: (() => void) | undefined;
  try {
    return await Promise.race([
      work,
      new Promise<never>((_resolve, reject) => {
        abort = () => {
          reject(
            signal.reason instanceof Error
              ? signal.reason
              : new Error("Request cancelled"),
          );
        };
        if (signal.aborted) abort();
        else signal.addEventListener("abort", abort, { once: true });
      }),
    ]);
  } finally {
    if (abort !== undefined) signal.removeEventListener("abort", abort);
  }
}

export function createPublicHttp(options: {
  origin: string;
  resolve?: Resolve;
  interfaceAddresses?: () => string[];
  request?: Request;
  createDispatcher?: (lookup: LookupFunction) => Dispatcher;
  timeoutMs?: number;
}) {
  const originHost = hostname(new URL(options.origin));
  const resolve: Resolve =
    options.resolve ?? ((host) => resolveAll(host, { all: true }));
  const request: Request =
    options.request ?? ((url, init) => httpFetch(url, init));
  const interfaces =
    options.interfaceAddresses ??
    (() =>
      Object.values(networkInterfaces()).flatMap(
        (entries) => entries?.map((entry) => entry.address) ?? [],
      ));

  async function addresses(
    host: string,
    signal: AbortSignal,
  ): Promise<LookupAddress[]> {
    if (ipaddr.isValid(host)) {
      return [
        { address: host, family: ipaddr.parse(host).kind() === "ipv4" ? 4 : 6 },
      ];
    }
    return untilAborted(resolve(host), signal);
  }

  return async (
    rawUrl: string,
    callerSignal?: AbortSignal,
  ): Promise<PublicPage> => {
    callerSignal?.throwIfAborted();
    const deadline = AbortSignal.timeout(options.timeoutMs ?? 20_000);
    const signal =
      callerSignal === undefined
        ? deadline
        : AbortSignal.any([callerSignal, deadline]);
    try {
      const denied = new Set(interfaces().map(normalizeAddress));
      if (!localName(originHost) || ipaddr.isValid(originHost)) {
        const appAddresses = await addresses(originHost, signal);
        if (appAddresses.length === 0) {
          throw new WebError(
            "UPSTREAM_FAILED",
            "The app address could not be checked. Try again later.",
          );
        }
        for (const entry of appAddresses)
          denied.add(normalizeAddress(entry.address));
      }
      let url: URL;
      try {
        url = new URL(rawUrl);
      } catch {
        blocked();
      }
      const visited = new Set<string>();
      for (let hop = 0; hop <= 5; hop++) {
        const host = hostname(url);
        if (
          !["http:", "https:"].includes(url.protocol) ||
          url.username !== "" ||
          url.password !== "" ||
          host === originHost ||
          localName(host) ||
          host.includes("%")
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
        const resolved = await addresses(host, signal);
        if (
          resolved.length === 0 ||
          resolved.some(
            (entry) =>
              !publicAddress(entry.address) ||
              denied.has(normalizeAddress(entry.address)),
          )
        )
          blocked();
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
                "User-Agent": "AI-Assistant/1.0",
                Accept:
                  "text/html, application/xhtml+xml, text/plain, application/json, text/*;q=0.8",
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
          return {
            url: url.href,
            contentType: response.headers.get("content-type") ?? "",
            ...(await boundedBody(response.body, signal)),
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
