// @vitest-environment node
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
import { afterAll, beforeAll, describe, expect, it } from "vite-plus/test";

import { configSchema } from "@/server/config";
import { ensureDataDirectories, getPaths, type Paths } from "@/server/paths";
import { createSandboxEnv } from "@/server/sandbox/env";
import type { Sandbox } from "@/server/sandbox/Sandbox";
import { createGondolinSandbox } from "@/server/sandbox/sharedSandbox";
import { SecretRuntime } from "@/server/secrets/SecretRuntime";

const sourceDataDir = process.env["SANDBOX_IT_DATA_DIR"];
const enabled = process.env["SANDBOX_IT"] === "1";
const context = BACKGROUND_CONTEXT;
const timeout = 300_000;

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
  );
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
    "keeps installs across a restart and shares /persist with the host",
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
        "DEBIAN_FRONTEND=noninteractive apt-get update -qq && DEBIAN_FRONTEND=noninteractive apt-get install -y -qq jq >/dev/null && jq --version && su -c 'echo su-ok' root && echo hello > /persist/hello.txt",
      );
      expect(install.exitCode, install.output).toBe(0);
      expect(install.output).toContain("su-ok");
      expect(
        await readFile(join(paths.sandboxPersist, "hello.txt"), "utf8"),
      ).toBe("hello\n");

      const uploadDir = join(paths.uploads, "upload-1");
      await mkdir(uploadDir, { recursive: true });
      await writeFile(join(uploadDir, "note.txt"), "from the chat");
      const upload = await run(
        env,
        "cat /uploads/upload-1/note.txt && ! touch /uploads/upload-1/new.txt 2>/dev/null && echo read-only",
      );
      expect(upload.exitCode, upload.output).toBe(0);
      expect(upload.output).toContain("from the chat");
      expect(upload.output).toContain("read-only");

      const escape = await run(
        env,
        "ln -s ../config/config.json /persist/escape; cat /persist/escape",
      );
      expect(escape.exitCode).not.toBe(0);
      expect(escape.output).not.toContain("host-only");

      const deadline = Date.now() + 120_000;
      while (first.state !== "stopped" && Date.now() < deadline) {
        await new Promise((done) => setTimeout(done, 500));
      }
      expect(first.state).toBe("stopped");
      expect(existsSync(paths.sandboxRootDisk)).toBe(true);

      const again = await run(env, "jq --version");
      expect(again.exitCode, again.output).toBe(0);
      await first.close();

      const second = createSandbox(paths);
      const resumed = await run(createSandboxEnv(second), "jq --version");
      expect(resumed.exitCode, resumed.output).toBe(0);
      await second.close();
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
});
