import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vite-plus/test";

import { loadConfig } from "@/server/config";
import { ensureDataDirectories, getPaths, type Paths } from "@/server/paths";

describe("loadConfig", () => {
  let paths: Paths;

  beforeEach(async () => {
    paths = getPaths(await mkdtemp(join(tmpdir(), "ai-assistant-config-")));
    ensureDataDirectories(paths);
  });

  afterEach(async () => {
    await rm(paths.root, { recursive: true, force: true });
  });

  const defaults = {
    sandbox: {
      memory: "2G",
      cpus: 2,
      diskSize: "16G",
      idleStopSeconds: 60,
      browserIdleStopSeconds: 600,
      maxKeepAwakeMinutes: 1440,
      allowSoftwareEmulation: false,
    },
  };

  it("writes the defaults when the file is missing", async () => {
    expect(loadConfig(paths)).toEqual(defaults);
    expect(JSON.parse(await readFile(paths.configFile, "utf8"))).toEqual(
      defaults,
    );
  });

  it("reads an existing file and fills in the defaults", async () => {
    await writeFile(
      paths.configFile,
      JSON.stringify({ sandbox: { idleStopSeconds: 300 } }),
    );

    expect(loadConfig(paths)).toEqual({
      sandbox: { ...defaults.sandbox, idleStopSeconds: 300 },
    });
  });

  it("rejects unknown sandbox keys", async () => {
    await writeFile(
      paths.configFile,
      JSON.stringify({ sandbox: { unknownKey: true } }),
    );

    expect(() => loadConfig(paths)).toThrow("unknownKey");
  });

  it("rejects invalid JSON with the file path", async () => {
    await writeFile(paths.configFile, "{");

    expect(() => loadConfig(paths)).toThrow(paths.configFile);
  });

  it("rejects unknown keys with the file path", async () => {
    await writeFile(paths.configFile, JSON.stringify({ unknownKey: true }));

    expect(() => loadConfig(paths)).toThrow(paths.configFile);
    expect(() => loadConfig(paths)).toThrow("unknownKey");
  });
});
