import type { DatabaseSync } from "node:sqlite";

export type SearchIndex = {
  table: string;
  index: string;
  key: string;
  columns: readonly { name: string; value: string }[];
};

export const activitySearchIndex: SearchIndex = {
  table: "activity",
  index: "activity_fts",
  key: "activity_id",
  columns: [{ name: "text", value: "row.text" }],
};

export const memorySearchIndex: SearchIndex = {
  table: "memory",
  index: "memory_fts",
  key: "memory_id",
  columns: [{ name: "content", value: "row.content" }],
};

export const messageSearchIndex: SearchIndex = {
  table: "message",
  index: "message_fts",
  key: "message_id",
  columns: [{ name: "text", value: "row.text" }],
};

export const attachmentSearchIndex: SearchIndex = {
  table: "attachment",
  index: "attachment_fts",
  key: "attachment_id",
  columns: [{ name: "name", value: "row.name" }],
};

export const messageLinkSearchIndex: SearchIndex = {
  table: "message_link",
  index: "message_link_fts",
  key: "link_id",
  columns: [
    { name: "url", value: "row.url" },
    { name: "title", value: "coalesce(row.title, '')" },
  ],
};

const searchIndexes = [
  activitySearchIndex,
  memorySearchIndex,
  messageSearchIndex,
  attachmentSearchIndex,
  messageLinkSearchIndex,
];

export function columnValues(search: SearchIndex, row: string): string[] {
  return search.columns.map((column) =>
    column.value.replaceAll("row.", `${row}.`),
  );
}

export function ensureSearchIndexes(client: DatabaseSync): void {
  for (const index of searchIndexes) {
    ensureSearchIndex(client, index);
  }
}

function ensureSearchIndex(client: DatabaseSync, search: SearchIndex) {
  const { table, index, key, columns } = search;
  if (!tableExists(client, table)) {
    throw new Error(
      `The app database has no ${table} table. Run db:push to create it.`,
    );
  }
  const names = columns.map((column) => column.name).join(", ");
  const values = (row: "new" | "row") => columnValues(search, row).join(", ");
  const triggers = ["after_insert", "after_delete", "after_update"].map(
    (event) => `${index}_${event}`,
  );
  const expectedColumns = [key, ...columns.map((column) => column.name)];
  const existingColumns = tableColumns(client, index);
  const outdated =
    existingColumns.length > 0 &&
    existingColumns.join(",") !== expectedColumns.join(",");
  const stale =
    outdated ||
    existingColumns.length === 0 ||
    triggers.some((trigger) => !triggerExists(client, trigger));

  client.exec("BEGIN IMMEDIATE");
  try {
    if (outdated) {
      client.exec(`DROP TABLE ${index};`);
      for (const trigger of triggers) {
        client.exec(`DROP TRIGGER IF EXISTS ${trigger};`);
      }
    }
    client.exec(`
      CREATE VIRTUAL TABLE IF NOT EXISTS ${index} USING fts5(
        ${key} UNINDEXED, ${names}, tokenize = 'trigram'
      );
      INSERT INTO ${index} (${index}, rank) VALUES ('secure-delete', 1);
      CREATE TRIGGER IF NOT EXISTS ${index}_after_insert AFTER INSERT ON ${table} BEGIN
        INSERT INTO ${index} (${key}, ${names}) VALUES (new.id, ${values("new")});
      END;
      CREATE TRIGGER IF NOT EXISTS ${index}_after_delete AFTER DELETE ON ${table} BEGIN
        DELETE FROM ${index} WHERE ${key} = old.id;
      END;
      CREATE TRIGGER IF NOT EXISTS ${index}_after_update AFTER UPDATE ON ${table} BEGIN
        DELETE FROM ${index} WHERE ${key} = old.id;
        INSERT INTO ${index} (${key}, ${names}) VALUES (new.id, ${values("new")});
      END;
    `);
    if (stale) {
      client.exec(`
        DELETE FROM ${index};
        INSERT INTO ${index} (${key}, ${names}) SELECT row.id, ${values("row")} FROM ${table} AS row;
      `);
    }
    client.exec("COMMIT");
  } catch (error) {
    client.exec("ROLLBACK");
    throw error;
  }
}

function tableColumns(client: DatabaseSync, name: string): string[] {
  if (!tableExists(client, name)) return [];
  return client
    .prepare(`SELECT name FROM pragma_table_info(?)`)
    .all(name)
    .map((row) => String(row["name"]));
}

function triggerExists(client: DatabaseSync, name: string): boolean {
  return (
    client
      .prepare(
        "SELECT 1 FROM sqlite_master WHERE type = 'trigger' AND name = ?",
      )
      .get(name) !== undefined
  );
}

function tableExists(client: DatabaseSync, name: string): boolean {
  return (
    client
      .prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?")
      .get(name) !== undefined
  );
}
