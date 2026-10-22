// @vitest-environment node

import {
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vite-plus/test";

import { loadVapidKeys, vapidSubject } from "@/server/push/vapid";

describe("loadVapidKeys", () => {
  let dir: string;
  let pushConfigFile: string;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "vapid-test-"));
    pushConfigFile = join(dir, "push.json");
  });

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  it("makes the keys once and reuses them", () => {
    const first = loadVapidKeys({ pushConfigFile });
    const second = loadVapidKeys({ pushConfigFile });

    expect(second).toEqual(first);
    expect(first.publicKey).toMatch(/^[A-Za-z0-9_-]{87}$/);
    expect(statSync(pushConfigFile).mode & 0o777).toBe(0o600);
    expect(JSON.parse(readFileSync(pushConfigFile, "utf8"))).toEqual({
      vapidPublicKey: first.publicKey,
      vapidPrivateKey: first.privateKey,
    });
  });

  it("rejects an invalid file", () => {
    writeFileSync(pushConfigFile, JSON.stringify({ vapidPublicKey: "x" }));

    expect(() => loadVapidKeys({ pushConfigFile })).toThrow(/invalid/);
  });
});

describe("vapidSubject", () => {
  it("uses an HTTPS origin and falls back to a mail address", () => {
    expect(vapidSubject("https://assistant.example")).toBe(
      "https://assistant.example",
    );
    expect(vapidSubject("http://localhost:3000")).toBe(
      "mailto:ai-assistant@localhost",
    );
  });
});
