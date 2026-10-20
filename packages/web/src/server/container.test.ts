import { mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vite-plus/test";

import { configSchema } from "@/server/config";
import { prepareDataDirectory } from "@/server/container";
import { ensureDataDirectories, getPaths } from "@/server/paths";

describe("prepareDataDirectory", () => {
  let dataDir: string;

  beforeEach(async () => {
    dataDir = await mkdtemp(join(tmpdir(), "ai-assistant-container-"));
  });

  afterEach(async () => {
    await rm(dataDir, { recursive: true, force: true });
  });

  it("creates the directories and the default config in an empty data directory", async () => {
    const { paths, config } = prepareDataDirectory({ DATA_DIR: dataDir });

    expect(config).toEqual(configSchema.parse({}));
    expect((await stat(paths.scratch)).isDirectory()).toBe(true);
    expect(JSON.parse(await readFile(paths.configFile, "utf8"))).toEqual(
      config,
    );
  });

  it("throws when the config file is invalid", async () => {
    const paths = getPaths(dataDir);
    ensureDataDirectories(paths);
    await writeFile(paths.configFile, JSON.stringify({ unknown: true }));

    expect(() => prepareDataDirectory({ DATA_DIR: dataDir })).toThrow(
      paths.configFile,
    );
  });
});
