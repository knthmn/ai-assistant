import { mkdtemp, readdir, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, describe, expect, it } from "vite-plus/test";

import {
  GUEST_FILES,
  installGuestFiles,
  isGuestCommand,
} from "@/server/sandbox/guestFiles";
import { APP_BIN_VM_DIR, BROWSER_VM_DIR } from "@/server/sandbox/vmPaths";

describe("guest files", () => {
  let target: string | undefined;

  afterEach(async () => {
    if (target !== undefined) {
      await rm(target, { recursive: true, force: true });
    }
  });

  it("bundles the browser scripts for /app/bin", () => {
    expect(Object.keys(GUEST_FILES).sort()).toEqual([
      "agent-browser",
      "browser-desktop",
      "close.mjs",
      "policies.json",
      "tabs.mjs",
    ]);
  });

  it("makes only the browser scripts commands", () => {
    expect(
      Object.entries(GUEST_FILES)
        .filter(([, text]) => isGuestCommand(text))
        .map(([name]) => name)
        .sort(),
    ).toEqual(["agent-browser", "browser-desktop"]);
  });

  it("uses the VM paths that the sandbox mounts", () => {
    expect(GUEST_FILES["agent-browser"]).toContain(
      `${APP_BIN_VM_DIR}/browser-desktop start`,
    );
    expect(GUEST_FILES["browser-desktop"]).toContain(
      `APP_BIN=${APP_BIN_VM_DIR}\n`,
    );
    expect(GUEST_FILES["browser-desktop"]).toContain(
      `PROFILE=${BROWSER_VM_DIR}/profile\n`,
    );
  });

  it("installs scripts as executables and replaces earlier files", async () => {
    target = await mkdtemp(join(tmpdir(), "ai-assistant-guest-"));
    await writeFile(join(target, "old-script"), "#!/bin/sh\n");

    installGuestFiles(target, {
      tool: "#!/bin/sh\necho hi\n",
      "data.json": "{}",
    });

    expect((await readdir(target)).sort()).toEqual(["data.json", "tool"]);
    expect((await stat(join(target, "tool"))).mode & 0o777).toBe(0o755);
    expect((await stat(join(target, "data.json"))).mode & 0o777).toBe(0o644);
  });
});
