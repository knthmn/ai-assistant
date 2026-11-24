// @vitest-environment node
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import {
  mkdir,
  mkdtemp,
  readFile,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import type { ExecutionEnv } from "@earendil-works/pi-durable/env";
import { registerEnvConformance } from "@earendil-works/pi-durable/testing";
import { pino } from "pino";
import { WebSocket } from "undici";
import { afterAll, beforeAll, describe, expect, it } from "vite-plus/test";

import { configSchema } from "@/server/config";
import { ensureDataDirectories, getPaths, type Paths } from "@/server/paths";
import { hasOpenTabs, readBrowserTabs } from "@/server/sandbox/browserDesktop";
import { createSandboxEnv } from "@/server/sandbox/env";
import { GUEST_FILES, installGuestFiles } from "@/server/sandbox/guestFiles";
import type { Sandbox } from "@/server/sandbox/Sandbox";
import { createGondolinSandbox } from "@/server/sandbox/sharedSandbox";
import { SecretRuntime } from "@/server/secrets/SecretRuntime";
import { SandboxBrowserService } from "@/server/services/SandboxBrowserService";

const sourceDataDir = process.env["SANDBOX_IT_DATA_DIR"];
const enabled = process.env["SANDBOX_IT"] === "1";
const context = BACKGROUND_CONTEXT;
const timeout = 300_000;
const APP_ORIGIN = "https://httpbin.org";

function createSandbox(
  paths: Paths,
  idleStopSeconds = 600,
  secrets = new SecretRuntime(),
) {
  return createGondolinSandbox(
    { logger: pino({ level: process.env["SANDBOX_IT_LOG"] ?? "silent" }) },
    paths,
    configSchema.parse({ sandbox: { idleStopSeconds } }).sandbox,
    secrets,
    APP_ORIGIN,
  );
}

function qemuPids(paths: Paths): number[] {
  return execFileSync("ps", ["-axwwo", "pid=,command="], { encoding: "utf8" })
    .split("\n")
    .filter(
      (line) =>
        /qemu-system-/.test(line) && line.includes(`${paths.sandboxImages}/`),
    )
    .map((line) => Number(line.trim().split(/\s+/)[0]));
}

async function run(env: ExecutionEnv, command: string) {
  let output = "";
  const result = await env.exec(
    command,
    {
      onOutput: (text) => {
        output += text;
      },
    },
    context,
  );
  if (!result.ok) {
    throw result.error;
  }
  return { exitCode: result.value.exitCode, output };
}

describe.skipIf(!enabled)("sandbox on a real VM", () => {
  let paths: Paths;

  beforeAll(async () => {
    if (sourceDataDir === undefined) {
      throw new Error(
        "Set SANDBOX_IT_DATA_DIR to a data directory with a built image",
      );
    }
    paths = getPaths(await mkdtemp(join(tmpdir(), "ai-assistant-sbx-it-")));
    ensureDataDirectories(paths);
    installGuestFiles(paths.appBin, GUEST_FILES);
    await writeFile(paths.configFile, '{"secret":"host-only"}');
    await symlink(
      resolve(getPaths(sourceDataDir).sandboxImages),
      paths.sandboxImages,
    );
  });

  afterAll(async () => {
    await rm(paths.root, { recursive: true, force: true });
  }, timeout);

  describe("conformance", () => {
    let sandbox: Sandbox;
    let env: ExecutionEnv;

    beforeAll(() => {
      sandbox = createSandbox(paths);
      env = createSandboxEnv(sandbox);
    });

    afterAll(async () => {
      await sandbox.close();
    }, timeout);

    registerEnvConformance(
      {
        describe,
        expect,
        it: (name, test, timeoutMs) => {
          it(name, test, timeoutMs ?? timeout);
        },
      },
      "sandbox env",
      async (use) => {
        const dir = await env.createTempDir("conformance-", context);
        if (!dir.ok) {
          throw dir.error;
        }
        const previous = env.cwd;
        env.cwd = dir.value;
        try {
          await use(env);
        } finally {
          env.cwd = previous;
          await env.remove(
            dir.value,
            { recursive: true, force: true },
            context,
          );
        }
      },
      { listFiles: true },
    );
  });

  it(
    "keeps installs across a restart and shares /workspace with the host",
    async () => {
      const first = createSandbox(paths, 2);
      const env = createSandboxEnv(first);

      const tools = await run(
        env,
        "node --version && npm --version && uv --version && mise --version && hostname && whoami && pwd",
      );
      expect(tools.exitCode, tools.output).toBe(0);
      expect(tools.output).toContain("sandbox");
      expect(tools.output).toContain("/root");

      const install = await run(
        env,
        "DEBIAN_FRONTEND=noninteractive apt-get update -qq && DEBIAN_FRONTEND=noninteractive apt-get install -y -qq jq >/dev/null && jq --version && su -c 'echo su-ok' root && echo hello > /workspace/hello.txt",
      );
      expect(install.exitCode, install.output).toBe(0);
      expect(install.output).toContain("su-ok");
      expect(await readFile(join(paths.workspace, "hello.txt"), "utf8")).toBe(
        "hello\n",
      );

      const uploadDir = join(paths.uploads, "upload-1");
      await mkdir(uploadDir, { recursive: true });
      await writeFile(join(uploadDir, "note.txt"), "from the chat");
      const upload = await run(
        env,
        "cat /app/uploads/upload-1/note.txt && ! touch /app/uploads/upload-1/new.txt 2>/dev/null && echo read-only",
      );
      expect(upload.exitCode, upload.output).toBe(0);
      expect(upload.output).toContain("from the chat");
      expect(upload.output).toContain("read-only");

      const skills = await run(
        env,
        "! test -e /persist && mkdir -p /app/skills/mine && echo ok > /app/skills/mine/SKILL.md && mkdir -p /app/browser/profile && echo writable",
      );
      expect(skills.exitCode, skills.output).toBe(0);
      expect(skills.output).toContain("writable");
      expect(
        await readFile(join(paths.skills, "mine", "SKILL.md"), "utf8"),
      ).toBe("ok\n");
      expect(existsSync(join(paths.browserProfile, "profile"))).toBe(true);

      await writeFile(join(paths.docs, "index.md"), "app docs");
      const docs = await run(
        env,
        "cat /app/docs/index.md && ! touch /app/docs/new.md 2>/dev/null && echo read-only",
      );
      expect(docs.exitCode, docs.output).toBe(0);
      expect(docs.output).toContain("app docs");
      expect(docs.output).toContain("read-only");

      const appBin = await run(
        env,
        "readlink /usr/local/bin/browser-desktop /usr/local/bin/agent-browser && test -x /app/bin/browser-desktop && ! touch /app/bin/new 2>/dev/null && echo read-only",
      );
      expect(appBin.exitCode, appBin.output).toBe(0);
      expect(appBin.output).toContain(
        "/app/bin/browser-desktop\n/app/bin/agent-browser",
      );
      expect(appBin.output).toContain("read-only");

      const oldImage = await run(
        env,
        "rm /usr/local/bin/browser-desktop && printf '#!/bin/sh\\necho old\\n' > /usr/local/bin/browser-desktop && chmod 755 /usr/local/bin/browser-desktop && ln -s /app/bin/removed /usr/local/bin/removed && echo planted",
      );
      expect(oldImage.output).toContain("planted");

      const escape = await run(
        env,
        "ln -s ../config/config.json /workspace/escape; cat /workspace/escape",
      );
      expect(escape.exitCode).not.toBe(0);
      expect(escape.output).not.toContain("host-only");

      const deadline = Date.now() + 120_000;
      while (first.state !== "stopped" && Date.now() < deadline) {
        await new Promise((done) => setTimeout(done, 500));
      }
      expect(first.state).toBe("stopped");
      expect(existsSync(paths.sandboxRootDisk)).toBe(true);

      const again = await run(
        env,
        "jq --version && readlink /usr/local/bin/browser-desktop && ! test -L /usr/local/bin/removed && echo relinked",
      );
      expect(again.exitCode, again.output).toBe(0);
      expect(again.output).toContain("/app/bin/browser-desktop\nrelinked");
      await first.close();

      const second = createSandbox(paths);
      const resumed = await run(createSandboxEnv(second), "jq --version");
      expect(resumed.exitCode, resumed.output).toBe(0);
      await second.close();
    },
    timeout,
  );

  it(
    "gives the guest swap, a low-memory killer and OOM priorities",
    async () => {
      const sandbox = createSandbox(paths);
      try {
        const memory = await run(
          createSandboxEnv(sandbox),
          "grep -c '^/dev/zram0 ' /proc/swaps; pgrep -x earlyoom >/dev/null && echo earlyoom; cat /proc/1/oom_score_adj /proc/$(cat /run/sshd.pid)/oom_score_adj /proc/self/oom_score_adj; df --output=size -k /tmp | tail -1; awk '/^MemTotal:/ { print $2 }' /proc/meminfo",
        );
        expect(memory.exitCode, memory.output).toBe(0);
        const [swaps, earlyoom, init, sshd, self, tmpKb, memKb] = memory.output
          .trim()
          .split("\n")
          .map((line) => line.trim());
        expect(swaps).toBe("1");
        expect(earlyoom).toBe("earlyoom");
        expect(init).toBe("-1000");
        expect(sshd).toBe("-1000");
        expect(self).toBe("0");
        expect(Number(tmpKb) / Number(memKb)).toBeCloseTo(0.25, 1);
      } finally {
        await sandbox.close();
      }
    },
    timeout,
  );

  it(
    "kills a hung machine, keeps its unsaved disk changes and boots again",
    async () => {
      const sandbox = createSandbox(paths);
      const env = createSandboxEnv(sandbox);
      try {
        const write = await run(
          env,
          "echo before-hang > /root/hang.txt && sync && echo written",
        );
        expect(write.output).toContain("written");
        const qemu = qemuPids(paths);
        expect(qemu).toHaveLength(1);
        const pid = qemu[0] ?? 0;
        process.kill(pid, "SIGSTOP");

        const started = Date.now();
        await expect(sandbox.checkHealth()).resolves.toBe("recovered");
        expect(Date.now() - started).toBeLessThan(30_000);
        expect(sandbox.state).toBe("stopped");
        expect(qemuPids(paths)).toEqual([]);
        expect(existsSync(paths.sandboxRootDisk)).toBe(true);

        const after = await run(env, "cat /root/hang.txt");
        expect(after.exitCode, after.output).toBe(0);
        expect(after.output).toContain("before-hang");
      } finally {
        await sandbox.close();
      }
    },
    timeout,
  );

  it(
    "keeps the machine up for open tabs and closes only one session's tab",
    async () => {
      const sandbox = createSandbox(paths);
      const env = createSandboxEnv(sandbox);
      const release = sandbox.hold();
      try {
        const vm = () => {
          const running = sandbox.running();
          if (running === undefined) {
            throw new Error("The sandbox is not running");
          }
          return running;
        };
        const open = await run(
          env,
          "agent-browser --session a open https://example.com && agent-browser --session b open https://example.org",
        );
        expect(open.exitCode, open.output).toBe(0);
        const both = await readBrowserTabs(vm());
        expect(both.tabs.map(({ session, url }) => ({ session, url }))).toEqual(
          expect.arrayContaining([
            { session: "a", url: "https://example.com/" },
            { session: "b", url: "https://example.org/" },
          ]),
        );
        expect(both.tabs).toHaveLength(2);
        expect(both.lastUsedMs).toBeGreaterThan(Date.now() - 120_000);
        expect(await hasOpenTabs(vm())).toBe(true);

        const closeA = await run(
          env,
          "agent-browser --session a tab close && agent-browser --session b get url",
        );
        expect(closeA.exitCode, closeA.output).toBe(0);
        expect(closeA.output).toContain("https://example.org/");
        expect(
          (await readBrowserTabs(vm())).tabs.map(({ session }) => session),
        ).toEqual(["b"]);

        await run(env, "agent-browser --session b tab close");
        expect(await hasOpenTabs(vm())).toBe(false);

        await run(env, "agent-browser --session a open https://example.com");
        await run(env, "browser-desktop stop");
        const restarted = await run(
          env,
          "agent-browser --session a open https://example.org && agent-browser --session a get url",
        );
        expect(restarted.exitCode, restarted.output).toBe(0);
        expect(restarted.output).toContain("https://example.org/");
      } finally {
        release();
        await sandbox.close();
      }

      const resumed = createSandbox(paths);
      try {
        const env = createSandboxEnv(resumed);
        const first = await run(env, "agent-browser --session a get url");
        expect(first.exitCode, first.output).toBe(0);
        const running = resumed.running();
        expect(running).toBeDefined();
        if (running !== undefined) {
          expect(await hasOpenTabs(running)).toBe(false);
        }
      } finally {
        await resumed.close();
      }
    },
    timeout,
  );

  it(
    "injects a secret only into HTTPS requests to its host",
    async () => {
      const secrets = new SecretRuntime();
      const placeholder = `AIA_SECRET_${"a".repeat(32)}`;
      const publish = (value: string) => {
        secrets.publish([
          {
            key: "echo",
            mode: "inject",
            hosts: ["postman-echo.com"],
            placeholder,
            value,
          },
        ]);
      };
      publish("it-secret-value");
      const sandbox = createSandbox(paths, 600, secrets);
      const env = createSandboxEnv(sandbox);
      const request = (url: string, format = "") =>
        run(
          env,
          `curl -sS ${format} -H "Authorization: Bearer ${placeholder}" ${url}`,
        );
      const status = '-o /dev/null -w "%{http_code}"';
      try {
        const allowed = await request("https://postman-echo.com/headers");
        expect(allowed.exitCode, allowed.output).toBe(0);
        expect(allowed.output).toContain("Bearer it-secret-value");

        expect((await request("https://example.com/", status)).output).toBe(
          "403",
        );
        expect(
          (await request("http://postman-echo.com/headers", status)).output,
        ).toBe("403");

        publish("it-rotated-value");
        const rotated = await request("https://postman-echo.com/headers");
        expect(rotated.output).toContain("Bearer it-rotated-value");
      } finally {
        await sandbox.close();
      }
    },
    timeout,
  );

  it(
    "shares a browser between the agent and a viewer and keeps its cookies",
    async () => {
      const first = createSandbox(paths);
      const env = createSandboxEnv(first);
      const release = first.hold();
      try {
        const browse = await run(
          env,
          "agent-browser open https://example.com && agent-browser get title && agent-browser screenshot /tmp/shot.png && test -s /tmp/shot.png && echo shot-ok",
        );
        expect(browse.exitCode, browse.output).toBe(0);
        expect(browse.output).toContain("Example Domain");
        expect(browse.output).toContain("shot-ok");

        const cookie = await run(
          env,
          `agent-browser eval 'document.cookie = "it=kept; max-age=86400; secure"; document.cookie'`,
        );
        expect(cookie.output).toContain("it=kept");

        const browser = new SandboxBrowserService({
          sandbox: first,
          logger: pino({ level: "silent" }),
        });
        await expect(browser.status()).resolves.toEqual({ running: true });
        const target = await browser.viewerTarget();
        expect(target).toBeDefined();
        const greeting = await new Promise<string>((done, fail) => {
          const socket = new WebSocket(target?.url ?? "", {
            protocols: ["binary"],
            headers: target?.headers ?? {},
          });
          socket.binaryType = "arraybuffer";
          socket.addEventListener("message", (event) => {
            done(Buffer.from(event.data as ArrayBuffer).toString("latin1"));
            socket.close();
          });
          socket.addEventListener("error", () => {
            fail(new Error("The viewer socket failed"));
          });
        });
        expect(greeting).toMatch(/^RFB /);

        const unauthenticated = await run(
          env,
          'curl -s -o /dev/null -w "%{http_code}" -H "Connection: Upgrade" -H "Upgrade: websocket" -H "Sec-WebSocket-Version: 13" -H "Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==" -H "Origin: http://127.0.0.1:6901" http://127.0.0.1:6901/websockify',
        );
        expect(unauthenticated.output).toBe("401");

        const viewerClosed = await run(
          env,
          "browser-desktop viewer-closed && echo reset",
        );
        expect(viewerClosed.output).toContain("reset");

        const policy = await run(
          env,
          "cmp /app/bin/policies.json /etc/chromium/policies/managed/assistant.json && echo same",
        );
        expect(policy.output).toContain("same");

        const app = await run(
          env,
          'curl -s -o /dev/null -w "%{http_code}" https://httpbin.org/get',
        );
        expect(app.output).toBe("403");
      } finally {
        release();
        await first.close();
      }

      const second = createSandbox(paths);
      try {
        const kept = await run(
          createSandboxEnv(second),
          "agent-browser open https://example.com && agent-browser eval 'document.cookie'",
        );
        expect(kept.exitCode, kept.output).toBe(0);
        expect(kept.output).toContain("it=kept");
      } finally {
        await second.close();
      }
    },
    timeout,
  );
});
