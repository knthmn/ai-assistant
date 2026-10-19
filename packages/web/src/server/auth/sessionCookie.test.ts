import { describe, expect, it, vi } from "vite-plus/test";

import {
  clearedSessionCookie,
  sessionCookie,
} from "@/server/auth/sessionCookie";

vi.mock("@/shared-env", () => ({
  sharedEnv: { ORIGIN: "http://localhost:3000" },
}));

describe("sessionCookie", () => {
  it("leaves out Secure for an http origin", () => {
    expect(sessionCookie("token")).not.toContain("Secure");
    expect(clearedSessionCookie()).not.toContain("Secure");
    expect(sessionCookie("token")).toContain("HttpOnly");
  });
});
