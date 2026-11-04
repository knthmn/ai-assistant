import { chmod, mkdir, mkdtemp, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";

import { afterEach, describe, expect, it } from "vite-plus/test";

import { ensureDataDirectories, getPaths } from "@/server/paths";

describe("getPaths", () => {
  it("resolves a relative data directory against the working directory", () => {
    const paths = getPaths("data");

    expect(paths.root).toBe(join(process.cwd(), "data"));
    expect(paths.appDatabaseFile).toBe(
      join(process.cwd(), "data", "persist", "db", "app.sqlite"),
    );
  });

  it("keeps the config and the database inside persist", () => {
    const paths = getPaths("/srv/data");

    expect(paths.persist).toBe("/srv/data/persist");
    expect(paths.configFile).toBe("/srv/data/persist/config/config.json");
    expect(paths.webSettingsFile).toBe("/srv/data/persist/config/web.json");
    expect(paths.appDatabaseFile).toBe("/srv/data/persist/db/app.sqlite");
  });

  it("backs up the agent's files and keeps its machine state in local", () => {
    const paths = getPaths("/srv/data");

    expect(paths.workspace).toBe("/srv/data/persist/workspace");
    expect(paths.skills).toBe("/srv/data/persist/skills");
    expect(paths.browserProfile).toBe("/srv/data/persist/browser");
    expect(paths.sandboxRootDisk).toBe("/srv/data/local/sandbox/root.qcow2");
    expect(paths.sandboxImages).toBe("/srv/data/local/sandbox/images");
    expect(paths.sandboxTemp).toBe("/srv/data/local/tmp");
    expect(paths.docs).toBe("/srv/data/local/docs");
    expect(paths.appBin).toBe("/srv/data/local/bin");
    expect(paths.thumbnails).toBe("/srv/data/local/thumbnails");
    expect(paths.linkPreviews).toBe("/srv/data/local/link-previews");
  });

  it("keeps every path inside the data directory", () => {
    const paths = getPaths("/srv/data");

    for (const path of Object.values(paths)) {
      expect(relative("/srv/data", path).startsWith("..")).toBe(false);
    }
  });
});

describe("ensureDataDirectories", () => {
  let dataDir: string | undefined;

  afterEach(async () => {
    if (dataDir !== undefined) {
      await chmod(join(dataDir, "persist", "db"), 0o700).catch(() => undefined);
      await rm(dataDir, { recursive: true, force: true });
    }
  });

  it.skipIf(process.getuid?.() === 0)(
    "rejects a directory that is not writable",
    async () => {
      dataDir = await mkdtemp(join(tmpdir(), "ai-assistant-paths-"));
      const paths = getPaths(dataDir);
      await mkdir(paths.db, { recursive: true });
      await chmod(paths.db, 0o555);

      expect(() => {
        ensureDataDirectories(paths);
      }).toThrow(paths.db);
    },
  );

  it("creates the data directories", async () => {
    dataDir = await mkdtemp(join(tmpdir(), "ai-assistant-paths-"));
    const paths = getPaths(dataDir);

    ensureDataDirectories(paths);

    for (const directory of [
      paths.persist,
      paths.config,
      paths.db,
      paths.uploads,
      paths.workspace,
      paths.skills,
      paths.browserProfile,
      paths.mounts,
      paths.local,
      paths.docs,
      paths.appBin,
      paths.sandboxLocal,
      paths.sandboxTemp,
    ]) {
      expect((await stat(directory)).isDirectory()).toBe(true);
    }
  });
});
