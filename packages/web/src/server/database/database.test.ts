import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { getTableName, sql } from "drizzle-orm";
import type { SQLiteTable } from "drizzle-orm/sqlite-core";
import { pino } from "pino";
import { afterEach, describe, expect, it } from "vite-plus/test";

import { getSharedDatabase } from "@/server/database/database";
import { schema } from "@/server/database/schema";
import { useTestDependencies } from "@/server/testUtils";

describe("getDatabase", () => {
  const { getContainer, nukeAppState } = useTestDependencies();

  function pragma(name: string) {
    const row = getContainer().cradle.database.get<Record<string, unknown>>(
      sql.raw(`PRAGMA ${name}`),
    );
    return row === undefined ? undefined : Object.values(row)[0];
  }

  it("sets the connection pragmas", () => {
    expect(pragma("journal_mode")).toBe("wal");
    expect(pragma("foreign_keys")).toBe(1);
    expect(pragma("busy_timeout")).toBe(5000);
    expect(pragma("temp_store")).toBe(2);
  });

  it("keeps foreign keys on after nukeAppState", () => {
    nukeAppState();

    expect(pragma("foreign_keys")).toBe(1);
  });

  it("lists every pushed table in the schema object", () => {
    const pushedTables = getContainer()
      .cradle.database.all<{ name: string }>(
        sql`SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '__drizzle%' AND name NOT GLOB '*_fts*'`,
      )
      .map((row) => row.name)
      .sort();
    const schemaTables = Object.values<SQLiteTable>(schema)
      .map((table) => getTableName(table))
      .sort();

    expect(pushedTables).toEqual(schemaTables);
  });

  it("starts with the activity search index and triggers", () => {
    const objects = getContainer()
      .cradle.database.all<{ name: string }>(
        sql`SELECT name FROM sqlite_master WHERE name IN ('activity_fts', 'activity_fts_after_insert', 'activity_fts_after_delete', 'activity_fts_after_update') ORDER BY name`,
      )
      .map((row) => row.name);

    expect(objects).toEqual([
      "activity_fts",
      "activity_fts_after_delete",
      "activity_fts_after_insert",
      "activity_fts_after_update",
    ]);
  });
});

describe("getSharedDatabase", () => {
  let dataDir: string | undefined;

  afterEach(async () => {
    for (const [file, client] of globalThis.sharedDatabaseClients ?? []) {
      if (dataDir !== undefined && file.startsWith(dataDir)) {
        client.close();
        globalThis.sharedDatabaseClients?.delete(file);
      }
    }
    if (dataDir !== undefined) {
      await rm(dataDir, { recursive: true, force: true });
    }
  });

  it("reuses one connection per file", async () => {
    dataDir = await mkdtemp(join(tmpdir(), "ai-assistant-shared-"));
    const logger = pino({ level: "silent" });
    const first = join(dataDir, "first.sqlite");
    const second = join(dataDir, "second.sqlite");

    expect(getSharedDatabase({ logger }, first).$client).toBe(
      getSharedDatabase({ logger }, first).$client,
    );
    expect(getSharedDatabase({ logger }, second).$client).not.toBe(
      getSharedDatabase({ logger }, first).$client,
    );
  });
});
