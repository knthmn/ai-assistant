import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

import type { TestProject } from "vite-plus/test/node";

import { pushSchema } from "@/server/database/pushSchema";
import { ensureSearchIndexes } from "@/server/database/searchIndex";
import { getPaths } from "@/server/paths";

export default async function setup(project: TestProject) {
  const dataDir = await mkdtemp(join(tmpdir(), "ai-assistant-template-"));

  try {
    await pushSchema(dataDir);
    const client = new DatabaseSync(getPaths(dataDir).appDatabaseFile);
    try {
      ensureSearchIndexes(client);
    } finally {
      client.close();
    }
  } catch (error) {
    await rm(dataDir, { recursive: true, force: true });
    throw error;
  }

  project.provide("templateDatabaseFile", getPaths(dataDir).appDatabaseFile);

  return async () => {
    await rm(dataDir, { recursive: true, force: true });
  };
}

declare module "vitest" {
  export interface ProvidedContext {
    templateDatabaseFile: string;
  }
}
