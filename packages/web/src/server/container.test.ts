import {
  copyFile,
  mkdtemp,
  readFile,
  rm,
  stat,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

import { pino } from "pino";
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  inject,
  it,
} from "vite-plus/test";

import { configSchema } from "@/server/config";
import { openAppDatabase, prepareDataDirectory } from "@/server/container";
import { docValues } from "@/server/docs/docValues";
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
    expect((await stat(paths.sandboxTemp)).isDirectory()).toBe(true);
    expect((await stat(paths.workspace)).isDirectory()).toBe(true);
    expect(JSON.parse(await readFile(paths.configFile, "utf8"))).toEqual(
      config,
    );
  });

  it("installs the rendered docs for the agent's machine", async () => {
    const { paths } = prepareDataDirectory({ DATA_DIR: dataDir });

    const index = await readFile(join(paths.docs, "index.md"), "utf8");
    expect(index).toContain("title: AI Assistant");
    const timers = await readFile(
      join(paths.docs, "features", "timers.md"),
      "utf8",
    );
    expect(timers).not.toContain("{{");
    expect(timers).toContain(
      `at most every ${docValues["timers.minInterval"] ?? ""}`,
    );
  });

  it("installs the app's guest files for /app/bin", async () => {
    const { paths } = prepareDataDirectory({ DATA_DIR: dataDir });

    const script = await stat(join(paths.appBin, "browser-desktop"));
    expect(script.mode & 0o111).not.toBe(0);
    expect(
      await readFile(join(paths.appBin, "agent-browser"), "utf8"),
    ).toContain("/app/bin/browser-desktop start");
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

describe("openAppDatabase", () => {
  let dataDir: string;

  beforeEach(async () => {
    dataDir = await mkdtemp(join(tmpdir(), "ai-assistant-container-"));
  });

  afterEach(async () => {
    for (const [file, client] of globalThis.sharedDatabaseClients ?? []) {
      if (file.startsWith(dataDir)) {
        client.close();
        globalThis.sharedDatabaseClients?.delete(file);
      }
    }
    await rm(dataDir, { recursive: true, force: true });
  });

  it("creates the search indexes in a pushed database", async () => {
    const paths = getPaths(dataDir);
    ensureDataDirectories(paths);
    await copyFile(inject("templateDatabaseFile"), paths.appDatabaseFile);
    const pushed = new DatabaseSync(paths.appDatabaseFile);
    pushed.exec("DROP TABLE memory_fts; DROP TABLE message_fts;");
    pushed.close();

    const database = openAppDatabase(
      { logger: pino({ level: "silent" }) },
      paths,
    );

    expect(
      database.$client
        .prepare(
          "SELECT name FROM sqlite_master WHERE name IN ('memory_fts', 'message_fts') ORDER BY name",
        )
        .all()
        .map((row) => row["name"]),
    ).toEqual(["memory_fts", "message_fts"]);
  });
});
