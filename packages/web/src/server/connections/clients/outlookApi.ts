import type * as z from "zod";

import { ClientError, type ProviderRequest } from "./contracts";

const origin = "https://graph.microsoft.com";
const version = `${origin}/v1.0`;
export const graphRoot = `${version}/me`;
export const immutableId = 'IdType="ImmutableId"';
export const directFileLimit = 2 * 1024 * 1024;

export function outlookThrottle(delays: (string | null)[]) {
  let longest = -1;
  for (const delay of delays) {
    if (delay && /^\d{1,9}$/u.test(delay))
      longest = Math.max(longest, Number(delay));
  }
  const wait = longest < 0 ? "later" : `in ${String(longest)} seconds`;
  return new ClientError(`Outlook is busy. Try again ${wait}.`, undefined, 429);
}

export function segment(value: string) {
  if (!value || value === "." || value === ".." || /[\\\r\n]/u.test(value))
    throw new ClientError("Invalid ID. Check the account and resource IDs.");
  return encodeURIComponent(value);
}

export function pageQuery(token: string | undefined): Record<string, string> {
  if (!token) return {};
  const query = new URLSearchParams(token);
  const cursor = query.get("$skiptoken");
  const skip = query.get("$skip");
  if (cursor) return { $skiptoken: cursor };
  if (skip && /^\d+$/u.test(skip)) return { $skip: skip };
  throw new ClientError("Invalid page token. Start again on the first page.");
}

export function nextQuery(link: string | undefined, path: string) {
  if (!link) return undefined;
  const url = new URL(link, graphRoot + path);
  if (url.origin !== origin || url.username || url.password)
    throw new ClientError("Invalid page link from Outlook.");
  return new URLSearchParams(pageQuery(url.search)).toString();
}

export function outlookApi(request: ProviderRequest) {
  return async function call<T>(
    path: string,
    schema: z.ZodType<T>,
    options: {
      method?: Parameters<ProviderRequest>[0]["method"];
      body?: unknown;
      etag?: string;
      query?: Record<string, string | number | undefined>;
      headers?: Record<string, string>;
    } = {},
  ) {
    const url = new URL((path === "/$batch" ? version : graphRoot) + path);
    for (const [key, value] of Object.entries(options.query ?? {}))
      if (value !== undefined) url.searchParams.append(key, String(value));
    const { Prefer, ...headers } = options.headers ?? {};
    const response = await request({
      url: url.href,
      method: options.method ?? "GET",
      headers: {
        "Content-Type": "application/json",
        Prefer: [immutableId, Prefer].filter(Boolean).join(", "),
        ...(options.etag ? { "If-Match": options.etag } : {}),
        ...headers,
      },
      ...(options.body === undefined
        ? {}
        : { body: JSON.stringify(options.body) }),
    });
    if (!response.ok)
      throw new ClientError(
        "Outlook rejected the request.",
        undefined,
        response.status,
      );
    const text = await response.text();
    return schema.parse(text ? (JSON.parse(text) as unknown) : null);
  };
}
