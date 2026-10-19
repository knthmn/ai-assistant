import { parse, serialize } from "cookie-es";

import { SESSION_LIFETIME_MS } from "@/server/auth/tokens";
import { sharedEnv } from "@/shared-env";

export const SESSION_COOKIE = "session";

export function readSessionToken(headers: Headers): string | null {
  const token = parse(headers.get("cookie") ?? "")[SESSION_COOKIE];
  // bearer:disable javascript_lang_observable_timing
  return token === undefined || token === "" ? null : token;
}

export function sessionCookie(token: string): string {
  return serialize(SESSION_COOKIE, token, {
    ...cookieAttributes(),
    maxAge: SESSION_LIFETIME_MS / 1000,
  });
}

export function clearedSessionCookie(): string {
  return serialize(SESSION_COOKIE, "", { ...cookieAttributes(), maxAge: 0 });
}

function cookieAttributes() {
  return {
    httpOnly: true,
    sameSite: "strict",
    path: "/",
    secure: new URL(sharedEnv.ORIGIN).protocol === "https:",
  } as const;
}
