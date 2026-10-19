import { DatabaseSync } from "node:sqlite";

export function openSqliteClient(file: string): DatabaseSync {
  const client = new DatabaseSync(file);
  client.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA foreign_keys = ON;
    PRAGMA busy_timeout = 5000;
    PRAGMA temp_store = MEMORY;
  `);
  return client;
}
