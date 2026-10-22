import { DatabaseSync } from "node:sqlite";

import { describe, expect, it } from "vite-plus/test";

import { ensureSearchIndexes } from "@/server/database/searchIndex";

function createBaseTables() {
  const client = new DatabaseSync(":memory:");
  client.exec(`
    CREATE TABLE memory (id TEXT PRIMARY KEY, content TEXT NOT NULL);
    CREATE TABLE message (id TEXT PRIMARY KEY, text TEXT NOT NULL);
  `);
  return client;
}

function matches(client: DatabaseSync, index: string, query: string) {
  return client
    .prepare(`SELECT * FROM ${index} WHERE ${index} MATCH ?`)
    .all(query)
    .map((row) => ({ ...row }));
}

describe("ensureSearchIndexes", () => {
  it("fills new indexes from existing rows", () => {
    const client = createBaseTables();
    client.exec(`
      INSERT INTO memory VALUES ('m1', 'likes green tea');
      INSERT INTO message VALUES ('c1', 'see the dentist');
    `);

    ensureSearchIndexes(client);

    expect(matches(client, "memory_fts", '"green"')).toEqual([
      { memory_id: "m1", content: "likes green tea" },
    ]);
    expect(matches(client, "message_fts", '"dentist"')).toEqual([
      { message_id: "c1", text: "see the dentist" },
    ]);
  });

  it("keeps indexes in sync and runs again without duplicates", () => {
    const client = createBaseTables();
    ensureSearchIndexes(client);
    client.exec("INSERT INTO message VALUES ('c1', 'first text')");
    ensureSearchIndexes(client);

    client.exec("UPDATE message SET text = 'second text' WHERE id = 'c1'");
    expect(matches(client, "message_fts", '"first"')).toEqual([]);
    expect(matches(client, "message_fts", '"second"')).toHaveLength(1);

    client.exec("DELETE FROM message");
    expect(matches(client, "message_fts", '"text"')).toEqual([]);
  });

  it("rebuilds an index whose triggers were dropped with a rebuilt table", () => {
    const client = createBaseTables();
    ensureSearchIndexes(client);
    client.exec(`
      INSERT INTO message VALUES ('c1', 'before rebuild');
      CREATE TABLE __new_message (id TEXT PRIMARY KEY, text TEXT NOT NULL);
      INSERT INTO __new_message SELECT * FROM message;
      DROP TABLE message;
      ALTER TABLE __new_message RENAME TO message;
      INSERT INTO message VALUES ('c2', 'after rebuild');
      DELETE FROM message WHERE id = 'c1';
    `);

    ensureSearchIndexes(client);

    expect(matches(client, "message_fts", '"rebuild"')).toEqual([
      { message_id: "c2", text: "after rebuild" },
    ]);
    client.exec("INSERT INTO message VALUES ('c3', 'later rebuild')");
    expect(matches(client, "message_fts", '"later"')).toHaveLength(1);
  });

  it("removes deleted text from the index storage", () => {
    const client = createBaseTables();
    ensureSearchIndexes(client);
    client.exec("INSERT INTO memory VALUES ('m1', 'bank pin zqxjv')");
    client.exec("DELETE FROM memory");

    const stored = client
      .prepare("SELECT block FROM memory_fts_data")
      .all()
      .map((row) => Buffer.from(row["block"] as Uint8Array).toString("latin1"))
      .join("");
    expect(stored).not.toContain("qxj");
  });

  it("rebuilds an index whose columns changed", () => {
    const client = createBaseTables();
    client.exec(`
      CREATE VIRTUAL TABLE memory_fts USING fts5(memory_id UNINDEXED, name, content, tokenize = 'trigram');
      INSERT INTO memory VALUES ('m1', 'likes green tea');
    `);

    ensureSearchIndexes(client);

    expect(matches(client, "memory_fts", '"green"')).toEqual([
      { memory_id: "m1", content: "likes green tea" },
    ]);
  });

  it("fails with a hint when a base table is missing", () => {
    const client = new DatabaseSync(":memory:");

    expect(() => {
      ensureSearchIndexes(client);
    }).toThrow("Run db:push");
  });
});
