import type * as z from "zod";

import { ClientError, type ProviderRequest } from "./contracts";

export function segment(value: string) {
  if (!value || value === "." || value === ".." || /[\\/\r\n]/u.test(value))
    throw new ClientError("Invalid ID. Check the account and resource IDs.");
  return encodeURIComponent(value);
}
export function googleApi(request: ProviderRequest, root: string) {
  return async function call<T>(
    path: string,
    schema: z.ZodType<T>,
    options: {
      method?: Parameters<ProviderRequest>[0]["method"];
      body?: unknown;
      etag?: string;
      query?: Record<string, string | number | undefined>;
    } = {},
  ) {
    const url = new URL(root + path);
    for (const [key, value] of Object.entries(options.query ?? {}))
      if (value !== undefined) url.searchParams.append(key, String(value));
    const response = await request({
      url: url.href,
      method: options.method ?? "GET",
      headers: {
        "Content-Type": "application/json",
        ...(options.etag ? { "If-Match": options.etag } : {}),
      },
      ...(options.body === undefined
        ? {}
        : { body: JSON.stringify(options.body) }),
    });
    if (!response.ok)
      throw new ClientError(
        "Request failed. Check the inputs and account permissions.",
      );
    return schema.parse(response.status === 204 ? null : await response.json());
  };
}
