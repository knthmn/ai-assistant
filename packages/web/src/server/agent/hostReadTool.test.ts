// @vitest-environment node
import {
  mkdir,
  mkdtemp,
  realpath,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import type { ToolExecutionApi } from "@earendil-works/pi-durable";
import type { ExecutionEnv } from "@earendil-works/pi-durable/env";
import { NodeExecutionEnv } from "@earendil-works/pi-durable/env/node";
import { createReadTool } from "@earendil-works/pi-durable/tools";
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vite-plus/test";

import { ASSISTANT_EXTENSION_NAME } from "@/server/agent/assistantExtension";
import {
  createHostReadTool,
  isMainAgentCall,
} from "@/server/agent/hostReadTool";
import { createSandboxEnv } from "@/server/sandbox/env";

const context = BACKGROUND_CONTEXT;

function stoppedSandbox() {
  const sandbox = {
    starts: 0,
    holds: 0,
    ensureRunning: () => {
      sandbox.starts++;
      return Promise.reject(new Error("the machine is stopped"));
    },
    hold: () => {
      sandbox.holds++;
      return () => undefined;
    },
    onStop: () => () => undefined,
    checkHealth: () => Promise.resolve("stopped" as const),
  };
  return sandbox;
}

function apiFor(env: ExecutionEnv, main = true): ToolExecutionApi {
  const extensions = main ? [{ name: ASSISTANT_EXTENSION_NAME }] : [];
  return {
    env,
    agent: () => Promise.resolve({ extensions }),
    models: { getModel: () => undefined },
  } as unknown as ToolExecutionApi;
}

function text(result: { output?: readonly unknown[] }): string {
  return (result.output ?? [])
    .flatMap((part) =>
      typeof part === "object" &&
      part !== null &&
      "type" in part &&
      part.type === "text" &&
      "text" in part
        ? [String(part.text)]
        : [],
    )
    .join("");
}

describe.skipIf(process.platform !== "linux")("createHostReadTool", () => {
  let dir: string;
  let skills: string;
  let docs: string;
  let outside: string;

  beforeEach(async () => {
    dir = await realpath(await mkdtemp(join(tmpdir(), "ai-assistant-host-")));
    skills = join(dir, "skills");
    docs = join(dir, "docs");
    outside = join(dir, "outside");
    await mkdir(join(skills, "anki"), { recursive: true });
    await mkdir(join(docs, "features"), { recursive: true });
    await mkdir(outside);
    await writeFile(
      join(skills, "anki", "SKILL.md"),
      "line 1\nline 2\nline 3\n",
    );
    await writeFile(join(docs, "features", "chat.md"), "# Chat\n");
    await writeFile(join(outside, "secret.txt"), "do not read");
  });

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  function tool() {
    return createHostReadTool(createReadTool(), {
      folders: [
        { vmDir: "/app/skills", hostDir: skills },
        { vmDir: "/app/docs", hostDir: docs },
      ],
      useHost: isMainAgentCall,
    });
  }

  it("reads a skill and a doc while the machine is stopped, without starting or holding it", async () => {
    const sandbox = stoppedSandbox();
    const env = createSandboxEnv(sandbox);

    const skill = await tool().execute(
      { path: "/app/skills/anki/SKILL.md", offset: 2, limit: 1 },
      apiFor(env),
      context,
    );
    const doc = await tool().execute(
      { path: "/app/docs/features/chat.md" },
      apiFor(env),
      context,
    );

    expect(text(skill)).toBe("line 2");
    expect(text(doc)).toBe("# Chat\n");
    expect(sandbox).toMatchObject({ starts: 0, holds: 0 });
  });

  it("resolves a relative path against the working directory", async () => {
    const env = createSandboxEnv(stoppedSandbox());
    env.cwd = "/app/skills/anki";

    const result = await tool().execute(
      { path: "SKILL.md" },
      apiFor(env),
      context,
    );

    expect(text(result)).toContain("line 1");
  });

  it("refuses a symbolic link that leaves the folder, like a missing file", async () => {
    await symlink(
      join(outside, "secret.txt"),
      join(skills, "anki", "link.txt"),
    );
    await symlink(outside, join(skills, "escape"));
    const env = createSandboxEnv(stoppedSandbox());

    await symlink(join(outside, "secret.txt", "x"), join(skills, "probe"));
    await symlink("../../outside/none", join(skills, "anki", "relative"));
    for (const path of [
      "/app/skills/anki/link.txt",
      "/app/skills/escape/secret.txt",
      "/app/skills/probe",
      "/app/skills/anki/relative",
    ]) {
      const result = tool().execute({ path }, apiFor(env), context);
      await expect(result).rejects.toThrow(
        `ENOENT: no such file or directory, open '${path}'`,
      );
    }
  });

  it("follows a symbolic link that stays inside the folder", async () => {
    await symlink(join(skills, "anki", "SKILL.md"), join(skills, "alias.md"));
    const env = createSandboxEnv(stoppedSandbox());

    const result = await tool().execute(
      { path: "/app/skills/alias.md" },
      apiFor(env),
      context,
    );

    expect(text(result)).toContain("line 1");
  });

  it("names the machine path, not the host path, in errors", async () => {
    const env = createSandboxEnv(stoppedSandbox());

    const missing = tool().execute(
      { path: "/app/skills/none/SKILL.md" },
      apiFor(env),
      context,
    );
    await expect(missing).rejects.toThrow(
      "ENOENT: no such file or directory, open '/app/skills/none/SKILL.md'",
    );
    const folder = tool().execute(
      { path: "/app/skills/anki" },
      apiFor(env),
      context,
    );
    await expect(folder).rejects.toThrow(
      "EISDIR: illegal operation on a directory, read",
    );
    await expect(folder).rejects.not.toThrow(dir);
    await symlink("loop", join(skills, "loop"));
    const loop = tool().execute(
      { path: "/app/skills/loop" },
      apiFor(env),
      context,
    );
    await expect(loop).rejects.toThrow(
      "ELOOP: too many symbolic links encountered, open '/app/skills/loop'",
    );
    const nul = tool().execute(
      { path: "/app/skills/anki/\0SKILL.md" },
      apiFor(env),
      context,
    );
    await expect(nul).rejects.not.toThrow(dir);
  });

  it("reads other paths through the machine", async () => {
    const machine = new NodeExecutionEnv({ cwd: dir });
    const opened = vi.spyOn(machine, "openBinaryReader");

    const result = await tool().execute(
      { path: join(outside, "secret.txt") },
      apiFor(machine),
      context,
    );

    expect(text(result)).toBe("do not read");
    expect(opened).toHaveBeenCalledOnce();
  });

  it("reads skills of an agent through the machine", async () => {
    const sandbox = stoppedSandbox();
    const env = createSandboxEnv(sandbox);

    const result = tool().execute(
      { path: "/app/skills/anki/SKILL.md" },
      apiFor(env, false),
      context,
    );

    await expect(result).rejects.toThrow();
    expect(sandbox.starts).toBeGreaterThan(0);
  });
});
