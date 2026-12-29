import * as z from "zod";

import { ClientError } from "./clients/contracts";
import type { Provider, RequestContext } from "./provider";

export const notionHeaders = { "Notion-Version": "2026-12-01" };
const host = "api.notion.com";
const Bot = z.object({
  id: z.string().min(1),
  name: z.string().nullish(),
  type: z.literal("bot"),
  bot: z.object({
    owner: z.object({ type: z.string() }),
    workspace_name: z.string().nullish(),
  }),
});
const Rejection = z.object({ message: z.string() });

function isRead({ method, url }: RequestContext) {
  return (
    method === "GET" ||
    url.pathname === "/v1/search" ||
    /^\/v1\/data_sources\/[^/]+\/query$/u.test(url.pathname)
  );
}
function capability(context: RequestContext) {
  const read = isRead(context);
  if (context.url.pathname === "/v1/comments")
    return read ? "Read comments" : "Insert comments";
  if (read) return "Read content";
  return context.method === "POST" ? "Insert content" : "Update content";
}
function waitSeconds(headers: Headers) {
  const value = headers.get("retry-after");
  const seconds = value === null ? NaN : Number(value);
  return Number.isFinite(seconds) && seconds >= 0 ? seconds : undefined;
}
const limited = (status: number) => status === 429 || status === 529;

export const notionProvider: Provider = {
  label: "Notion",
  permissions: ["read", "write"],
  hosts: { notion: host },
  timeoutMs: { notion: 70_000 },
  clients: {},
  credential: {
    type: "token",
    async check(http, token) {
      const response = await http(`https://${host}/v1/users/me`, {
        method: "GET",
        headers: { ...notionHeaders, Authorization: `Bearer ${token}` },
      }).catch(() => undefined);
      if (response?.status === 401) return { type: "rejected" };
      const parsed = Bot.safeParse(response?.body);
      if (response?.status !== 200 || !parsed.success)
        return { type: "unavailable" };
      const { id, name, bot } = parsed.data;
      if (bot.owner.type !== "workspace") return { type: "personal" };
      const account = bot.workspace_name?.trim() || "Notion";
      return { type: "ok", key: id, name: name?.trim() || account, account };
    },
  },
  granted: (_scopes, service) => service === "notion",
  messages: {
    reconnect:
      "Notion rejected the token. The user can replace it in Settings.",
    rejected: "Notion rejected the token. The user can replace it in Settings.",
  },
  retryDelay({ status, headers }, context, attempt) {
    if (
      attempt >= 2 ||
      !(limited(status) || (status >= 500 && isRead(context)))
    )
      return undefined;
    return (waitSeconds(headers) ?? 2 ** attempt) * 1000;
  },
  failure({ status, headers, body }, context) {
    if (status === 403)
      return new ClientError(
        `Notion refused the request. The user can check that "${capability(context)}" is on for this connection in Notion, under Configuration.`,
      );
    if (status === 404)
      return new ClientError(
        `Not found, or not shared with ${context.ref}. The user can share the page in Notion, under Content access of the connection.`,
      );
    if (status === 409)
      return new ClientError(
        "Another change happened at the same time. Check the page and try again.",
      );
    if (limited(status)) {
      const seconds = waitSeconds(headers);
      return new ClientError(
        `Notion is busy. Try again ${seconds === undefined ? "later" : `in ${String(Math.ceil(seconds))} seconds`}.`,
      );
    }
    if (status >= 500)
      return new ClientError(
        isRead(context)
          ? "Notion could not answer. Try again later."
          : `The result is unknown. ${context.readable ? "Check the page" : "Ask the user to check the page"} before trying again.`,
      );
    const message = Rejection.safeParse(body);
    return new ClientError(
      "Notion rejected the input. Check it and try again.",
      context.readable && message.success
        ? message.data.message.slice(0, 4000)
        : undefined,
    );
  },
};
