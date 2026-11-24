// @vitest-environment node
import { mkdtemp, readFile, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import type { ExecutionEnv } from "@earendil-works/pi-durable/env";
import { localDaemon } from "@earendil-works/pi-env";
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vite-plus/test";

import { createSandboxEnv } from "@/server/sandbox/env";
import { HOME_VM_DIR } from "@/server/sandbox/vmPaths";

const context = BACKGROUND_CONTEXT;

function fakeSandbox() {
  const stopListeners = new Set<() => void>();
  const sandbox = {
    starts: 0,
    held: 0,
    maxHeld: 0,
    ensureRunning() {
      sandbox.starts++;
      return Promise.resolve({
        host: "127.0.0.1",
        port: 22,
        user: "root",
        identityFile: "/key",
      });
    },
    hold() {
      sandbox.held++;
      sandbox.maxHeld = Math.max(sandbox.maxHeld, sandbox.held);
      return () => {
        sandbox.held--;
      };
    },
    health: "ok" as "ok" | "recovered" | "stopped",
    checkHealth: vi.fn(() => Promise.resolve(sandbox.health)),
    onStop(listener: () => void) {
      stopListeners.add(listener);
      return () => stopListeners.delete(listener);
    },
    stop() {
      for (const listener of stopListeners) {
        listener();
      }
    },
  };
  return sandbox;
}

async function run(env: ExecutionEnv, command: string) {
  let output = "";
  const result = await env.exec(
    command,
    { onOutput: (text) => (output += text) },
    context,
  );
  if (!result.ok) {
    throw result.error;
  }
  return output.trim();
}

describe("createSandboxEnv", () => {
  let dir: string;

  beforeEach(async () => {
    dir = await realpath(await mkdtemp(join(tmpdir(), "ai-assistant-env-")));
  });

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it("starts the sandbox lazily and holds it during each call", async () => {
    const sandbox = fakeSandbox();
    const env = createSandboxEnv(sandbox, {
      daemonCommand: () => [localDaemon()],
    });

    expect(env.id).toBe("sandbox");
    expect(env.cwd).toBe(HOME_VM_DIR);
    expect(sandbox.starts).toBe(0);

    env.cwd = dir;
    expect(await run(env, "pwd")).toBe(dir);
    expect(sandbox.starts).toBe(1);
    expect(sandbox.maxHeld).toBe(1);
    expect(sandbox.held).toBe(0);
    sandbox.stop();
  });

  it("connects again after the sandbox stopped and keeps the cwd", async () => {
    const sandbox = fakeSandbox();
    const env = createSandboxEnv(sandbox, {
      daemonCommand: () => [localDaemon()],
    });
    env.cwd = dir;
    await run(env, "true");

    sandbox.stop();

    expect(await run(env, "pwd")).toBe(dir);
    expect(sandbox.starts).toBe(2);
    sandbox.stop();
  });

  it("checks the machine and retries once when pi-env fails to start", async () => {
    const sandbox = fakeSandbox();
    let attempt = 0;
    const env = createSandboxEnv(sandbox, {
      daemonCommand: () => {
        attempt++;
        return attempt === 1 ? ["/bin/sh", "-c", "exit 255"] : [localDaemon()];
      },
    });
    sandbox.checkHealth.mockImplementation(() => {
      sandbox.stop();
      return Promise.resolve("recovered" as const);
    });
    env.cwd = dir;

    expect(await run(env, "pwd")).toBe(dir);
    expect(sandbox.checkHealth).toHaveBeenCalledTimes(1);
    expect(attempt).toBe(2);
    expect(sandbox.held).toBe(0);
    sandbox.stop();
  });

  it("does not retry a call that was lost after it started", async () => {
    vi.useFakeTimers({
      toFake: ["setInterval", "Date"],
      shouldAdvanceTime: true,
    });
    const sandbox = fakeSandbox();
    sandbox.health = "recovered";
    const env = createSandboxEnv(sandbox, {
      daemonCommand: () => [localDaemon()],
    });
    env.cwd = dir;
    const marker = join(dir, "runs");

    try {
      const pending = env.exec(
        `echo $PPID > ${marker}.pid; echo run >> ${marker}; kill -STOP $PPID`,
        undefined,
        context,
      );
      await vi.waitFor(async () => {
        expect(await readFile(marker, "utf8")).toBe("run\n");
      });
      await vi.advanceTimersByTimeAsync(40_000);
      const result = await pending;

      expect(result.ok ? "" : result.error.message).toContain(
        "pi-env connection timed out",
      );
      expect(sandbox.checkHealth).toHaveBeenCalledTimes(1);
      expect(await readFile(marker, "utf8")).toBe("run\n");
    } finally {
      vi.useRealTimers();
      sandbox.stop();
      const pid = Number(
        await readFile(`${marker}.pid`, "utf8").catch(() => ""),
      );
      if (pid > 0) {
        for (const signal of ["SIGCONT", "SIGKILL"] as const) {
          try {
            process.kill(pid, signal);
          } catch {
            break;
          }
        }
      }
    }
  });

  it("does not retry when the machine is healthy", async () => {
    const sandbox = fakeSandbox();
    const env = createSandboxEnv(sandbox, {
      daemonCommand: () => ["/bin/sh", "-c", "exit 255"],
    });

    const result = await env.exec("true", undefined, context);

    expect(result.ok ? "" : result.error.message).toContain(
      "pi-env exited with code 255",
    );
    expect(sandbox.checkHealth).toHaveBeenCalledTimes(1);
    expect(sandbox.starts).toBe(1);
  });

  it("does not check the machine for other errors", async () => {
    const sandbox = fakeSandbox();
    const env = createSandboxEnv(sandbox, {
      daemonCommand: () => [localDaemon()],
    });
    env.cwd = dir;

    const result = await env.readTextFile(join(dir, "missing"), context);

    expect(result.ok).toBe(false);
    expect(sandbox.checkHealth).not.toHaveBeenCalled();
    sandbox.stop();
  });

  it("returns the reason when the sandbox cannot start", async () => {
    const sandbox = fakeSandbox();
    sandbox.ensureRunning = () =>
      Promise.reject(new Error("The sandbox is unavailable: no image"));
    const env = createSandboxEnv(sandbox, {
      daemonCommand: () => [localDaemon()],
    });

    const result = await env.exec("true", undefined, context);

    expect(result.ok).toBe(false);
    expect(result.ok ? "" : result.error.message).toContain("no image");
    expect(sandbox.held).toBe(0);
  });
});
