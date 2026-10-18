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

  it("writes the defaults when the file is missing", async () => {
    expect(loadConfig(paths)).toEqual({});
    expect(JSON.parse(await readFile(paths.configFile, "utf8"))).toEqual({});
  });

  it("reads an existing file", async () => {
    await writeFile(paths.configFile, "{}");

    expect(loadConfig(paths)).toEqual({});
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
