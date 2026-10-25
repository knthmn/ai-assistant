import { describe, expect, it } from "vite-plus/test";

import {
  clearedSessionCookie,
  sessionCookie,
} from "@/server/auth/sessionCookie";

const ORIGIN = "http://localhost:3000";

describe("sessionCookie", () => {
  it("leaves out Secure for an http origin", () => {
    expect(sessionCookie("token", ORIGIN)).not.toContain("Secure");
    expect(clearedSessionCookie(ORIGIN)).not.toContain("Secure");
    expect(sessionCookie("token", ORIGIN)).toContain("HttpOnly");
  });
});
