import { parse, serialize } from "cookie-es";

import { SESSION_LIFETIME_MS } from "@/server/auth/tokens";

const SESSION_COOKIE = "session";

export function sessionCookieName(appOrigin: string): string {
  return isHttps(appOrigin) ? `__Host-${SESSION_COOKIE}` : SESSION_COOKIE;
}

export function readSessionToken(
  headers: Headers,
  appOrigin: string,
): string | null {
  const token = parse(headers.get("cookie") ?? "")[
    sessionCookieName(appOrigin)
  ];
  // bearer:disable javascript_lang_observable_timing
  return token === undefined || token === "" ? null : token;
}

export function sessionCookie(token: string, appOrigin: string): string {
  return serialize(sessionCookieName(appOrigin), token, {
    ...cookieAttributes(appOrigin),
    maxAge: SESSION_LIFETIME_MS / 1000,
  });
}

export function clearedSessionCookie(appOrigin: string): string {
  return serialize(sessionCookieName(appOrigin), "", {
    ...cookieAttributes(appOrigin),
    maxAge: 0,
  });
}

function cookieAttributes(appOrigin: string) {
  return {
    httpOnly: true,
    sameSite: "strict",
    path: "/",
    secure: isHttps(appOrigin),
  } as const;
}

function isHttps(appOrigin: string): boolean {
  return new URL(appOrigin).protocol === "https:";
}
