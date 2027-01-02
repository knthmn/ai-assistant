import { describe, expect, it } from "vite-plus/test";

import {
  clearedSessionCookie,
  readSessionToken,
  sessionCookie,
} from "@/server/auth/sessionCookie";

const ORIGIN = "http://localhost:3000";
const HTTPS_ORIGIN = "https://assistant.example.com";

describe("sessionCookie", () => {
  it("leaves out Secure for an http origin", () => {
    expect(sessionCookie("token", ORIGIN)).not.toContain("Secure");
    expect(clearedSessionCookie(ORIGIN)).not.toContain("Secure");
    expect(sessionCookie("token", ORIGIN)).toContain("HttpOnly");
  });

  it("uses an unprefixed name for an http origin", () => {
    expect(sessionCookie("token", ORIGIN)).toMatch(/^session=token;/);
    expect(
      readSessionToken(new Headers({ cookie: "session=token" }), ORIGIN),
    ).toBe("token");
  });

  it("meets the __Host- rules for an https origin", () => {
    for (const cookie of [
      sessionCookie("token", HTTPS_ORIGIN),
      clearedSessionCookie(HTTPS_ORIGIN),
    ]) {
      expect(cookie).toMatch(/^__Host-session=/);
      expect(cookie).toContain("Secure");
      expect(cookie).toContain("Path=/");
      expect(cookie).not.toContain("Domain");
    }
  });

  it("ignores an unprefixed cookie for an https origin", () => {
    expect(
      readSessionToken(
        new Headers({ cookie: "session=planted" }),
        HTTPS_ORIGIN,
      ),
    ).toBeNull();
    expect(
      readSessionToken(
        new Headers({ cookie: "session=planted; __Host-session=token" }),
        HTTPS_ORIGIN,
      ),
    ).toBe("token");
  });
});
