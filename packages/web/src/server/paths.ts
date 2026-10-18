import { accessSync, constants, mkdirSync } from "node:fs";
import { join, resolve } from "node:path";

export type Paths = ReturnType<typeof getPaths>;

export function getPaths(dataDir: string) {
  const root = resolve(dataDir);
  const persist = join(root, "persist");
  const config = join(persist, "config");
  const db = join(persist, "db");

  return {
    root,
    persist,
    config,
    configFile: join(config, "config.json"),
    authFile: join(config, "auth.json"),
    db,
    appDatabaseFile: join(db, "app.sqlite"),
    agentDatabaseFile: join(db, "agent.sqlite"),
    mounts: join(root, "mounts"),
    cache: join(root, "cache"),
    claudeConfig: join(root, "cache", "claude"),
    scratch: join(root, "scratch"),
  };
}

export function ensureDataDirectories(paths: Paths): void {
  const directories = [
    paths.persist,
    paths.config,
    paths.db,
    paths.mounts,
    paths.cache,
    paths.claudeConfig,
    paths.scratch,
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
