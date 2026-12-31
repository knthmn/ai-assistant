import { accessSync, constants, mkdirSync } from "node:fs";
import { join, resolve } from "node:path";

export type Paths = ReturnType<typeof getPaths>;

export function getPaths(dataDir: string) {
  const root = resolve(dataDir);
  const persist = join(root, "persist");
  const config = join(persist, "config");
  const db = join(persist, "db");
  const local = join(root, "local");
  const sandboxLocal = join(local, "sandbox");
  const sandboxImages = join(sandboxLocal, "images");
  const sandboxGondolin = join(sandboxLocal, "gondolin");

  return {
    root,
    persist,
    config,
    configFile: join(config, "config.json"),
    authFile: join(config, "auth.json"),
    modelSettingsFile: join(config, "models.json"),
    modelCatalogFile: join(config, "model-catalog.json"),
    webSettingsFile: join(config, "web.json"),
    pushConfigFile: join(config, "push.json"),
    fcmServiceAccountFile: join(config, "fcm-service-account.json"),
    instructionsFile: join(config, "instructions.md"),
    db,
    appDatabaseFile: join(db, "app.sqlite"),
    agentDatabaseFile: join(db, "agent.sqlite"),
    uploads: join(persist, "uploads"),
    workspace: join(persist, "workspace"),
    skills: join(persist, "skills"),
    browserProfile: join(persist, "browser"),
    mounts: join(root, "mounts"),
    local,
    claudeConfig: join(local, "claude"),
    docs: join(local, "docs"),
    appBin: join(local, "bin"),
    thumbnails: join(local, "thumbnails"),
    linkPreviews: join(local, "link-previews"),
    sandboxLocal,
    sandboxImages,
    sandboxCurrentImageFile: join(sandboxImages, "current"),
    sandboxRootDisk: join(sandboxLocal, "root.qcow2"),
    sandboxOrphanedRootDisk: join(sandboxLocal, "root.qcow2.orphaned"),
    sandboxCrashedRootDisk: join(sandboxLocal, "crashed.qcow2"),
    sandboxGondolinImages: join(sandboxGondolin, "images"),
    sandboxGondolinHelpers: join(sandboxGondolin, "helpers"),
    sandboxGondolinSessions: join(sandboxGondolin, "sessions"),
    sandboxGondolinCerts: join(sandboxGondolin, "ssl"),
    sandboxTemp: join(local, "tmp"),
  };
}

export function ensureDataDirectories(paths: Paths): void {
  const directories = [
    paths.persist,
    paths.config,
    paths.db,
    paths.uploads,
    paths.workspace,
    paths.skills,
    paths.browserProfile,
    paths.mounts,
    paths.local,
    paths.claudeConfig,
    paths.docs,
    paths.appBin,
    paths.thumbnails,
    paths.linkPreviews,
    paths.sandboxLocal,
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
