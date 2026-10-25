import { accessSync, constants, mkdirSync } from "node:fs";
import { join, resolve } from "node:path";

export type Paths = ReturnType<typeof getPaths>;

export function getPaths(dataDir: string) {
  const root = resolve(dataDir);
  const persist = join(root, "persist");
  const config = join(persist, "config");
  const db = join(persist, "db");
  const cache = join(root, "cache");
  const sandboxCache = join(cache, "sandbox");
  const sandboxImages = join(sandboxCache, "images");
  const sandboxGondolin = join(sandboxCache, "gondolin");
  const scratch = join(root, "scratch");

  return {
    root,
    persist,
    config,
    configFile: join(config, "config.json"),
    authFile: join(config, "auth.json"),
    modelSettingsFile: join(config, "models.json"),
    webSettingsFile: join(config, "web.json"),
    pushConfigFile: join(config, "push.json"),
    instructionsFile: join(config, "instructions.md"),
    db,
    appDatabaseFile: join(db, "app.sqlite"),
    agentDatabaseFile: join(db, "agent.sqlite"),
    uploads: join(persist, "uploads"),
    mounts: join(root, "mounts"),
    cache,
    claudeConfig: join(cache, "claude"),
    scratch,
    sandboxPersist: join(persist, "sandbox"),
    sandboxSkills: join(persist, "sandbox", "skills"),
    docs: join(cache, "docs"),
    sandboxCache,
    sandboxImages,
    sandboxCurrentImageFile: join(sandboxImages, "current"),
    sandboxRootDisk: join(sandboxCache, "root.qcow2"),
    sandboxOrphanedRootDisk: join(sandboxCache, "root.qcow2.orphaned"),
    sandboxGondolinImages: join(sandboxGondolin, "images"),
    sandboxGondolinHelpers: join(sandboxGondolin, "helpers"),
    sandboxGondolinSessions: join(sandboxGondolin, "sessions"),
    sandboxGondolinCerts: join(sandboxGondolin, "ssl"),
    sandboxTemp: join(scratch, "sandbox"),
  };
}

export function ensureDataDirectories(paths: Paths): void {
  const directories = [
    paths.persist,
    paths.config,
    paths.db,
    paths.uploads,
    paths.mounts,
    paths.cache,
    paths.claudeConfig,
    paths.scratch,
    paths.sandboxPersist,
    paths.docs,
    paths.sandboxCache,
    paths.sandboxTemp,
  ];

  for (const directory of directories) {
    try {
      mkdirSync(directory, { recursive: true, mode: 0o700 });
      accessSync(directory, constants.W_OK);
    } catch (error) {
      throw new Error(`Data directory ${directory} is not writable`, {
        cause: error,
      });
    }
  }
}
