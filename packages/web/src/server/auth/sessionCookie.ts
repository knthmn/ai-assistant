import { parse, serialize } from "cookie-es";

import { SESSION_LIFETIME_MS } from "@/server/auth/tokens";

export const SESSION_COOKIE = "session";

export function readSessionToken(headers: Headers): string | null {
  const token = parse(headers.get("cookie") ?? "")[SESSION_COOKIE];
  // bearer:disable javascript_lang_observable_timing
  return token === undefined || token === "" ? null : token;
}

export function sessionCookie(token: string, appOrigin: string): string {
  return serialize(SESSION_COOKIE, token, {
    ...cookieAttributes(appOrigin),
    maxAge: SESSION_LIFETIME_MS / 1000,
  });
}

export function clearedSessionCookie(appOrigin: string): string {
  return serialize(SESSION_COOKIE, "", {
    ...cookieAttributes(appOrigin),
    maxAge: 0,
  });
}

function cookieAttributes(appOrigin: string) {
  return {
    httpOnly: true,
    sameSite: "strict",
    path: "/",
    secure: new URL(appOrigin).protocol === "https:",
  } as const;
}
