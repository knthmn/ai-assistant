import { DatabaseSync } from "node:sqlite";

import { describe, expect, it } from "vite-plus/test";

import { ensureSearchIndexes } from "@/server/database/searchIndex";

function createBaseTables() {
  const client = new DatabaseSync(":memory:");
  client.exec(`
    CREATE TABLE activity (id TEXT PRIMARY KEY, text TEXT NOT NULL);
    CREATE TABLE memory (id TEXT PRIMARY KEY, content TEXT NOT NULL);
    CREATE TABLE message (id TEXT PRIMARY KEY, text TEXT NOT NULL);
    CREATE TABLE attachment (id TEXT PRIMARY KEY, name TEXT NOT NULL);
    CREATE TABLE message_link (id TEXT PRIMARY KEY, url TEXT NOT NULL, title TEXT);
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
      INSERT INTO activity VALUES ('a1', 'archived the electricity bill');
      INSERT INTO memory VALUES ('m1', 'likes green tea');
      INSERT INTO message VALUES ('c1', 'see the dentist');
    `);

    ensureSearchIndexes(client);

    expect(matches(client, "activity_fts", '"electricity"')).toEqual([
      { activity_id: "a1", text: "archived the electricity bill" },
    ]);
    expect(matches(client, "memory_fts", '"green"')).toEqual([
      { memory_id: "m1", content: "likes green tea" },
    ]);
    expect(matches(client, "message_fts", '"dentist"')).toEqual([
      { message_id: "c1", text: "see the dentist" },
    ]);
  });

  it("indexes file names and link URLs with optional titles", () => {
    const client = createBaseTables();
    ensureSearchIndexes(client);
    client.exec(`
      INSERT INTO attachment VALUES ('f1', 'holiday-photo.png');
      INSERT INTO message_link VALUES ('l1', 'https://example.com/recipes', NULL);
      INSERT INTO message_link VALUES ('l2', 'https://example.org', 'Garden notes');
    `);

    expect(matches(client, "attachment_fts", '"holiday"')).toEqual([
      { attachment_id: "f1", name: "holiday-photo.png" },
    ]);
    expect(matches(client, "message_link_fts", '"recipes"')).toEqual([
      { link_id: "l1", url: "https://example.com/recipes", title: "" },
    ]);
    expect(matches(client, "message_link_fts", '"garden"')).toEqual([
      { link_id: "l2", url: "https://example.org", title: "Garden notes" },
    ]);
  });

  it("keeps indexes in sync and runs again without duplicates", () => {
    const client = createBaseTables();
    ensureSearchIndexes(client);
    client.exec("INSERT INTO activity VALUES ('a1', 'first result')");
    ensureSearchIndexes(client);

    client.exec("UPDATE activity SET text = 'second result' WHERE id = 'a1'");
    expect(matches(client, "activity_fts", '"first"')).toEqual([]);
    expect(matches(client, "activity_fts", '"second"')).toHaveLength(1);

    client.exec("DELETE FROM activity");
    expect(matches(client, "activity_fts", '"result"')).toEqual([]);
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

  it("repairs the activity index and its triggers after a table rebuild", () => {
    const client = createBaseTables();
    ensureSearchIndexes(client);
    client.exec(`
      INSERT INTO activity VALUES ('a1', 'before rebuild');
      CREATE TABLE __new_activity (id TEXT PRIMARY KEY, text TEXT NOT NULL);
      INSERT INTO __new_activity SELECT * FROM activity;
      DROP TABLE activity;
      ALTER TABLE __new_activity RENAME TO activity;
      INSERT INTO activity VALUES ('a2', 'after rebuild');
      DELETE FROM activity WHERE id = 'a1';
    `);

    ensureSearchIndexes(client);

    expect(matches(client, "activity_fts", '"rebuild"')).toEqual([
      { activity_id: "a2", text: "after rebuild" },
    ]);
    client.exec("INSERT INTO activity VALUES ('a3', 'later rebuild')");
    expect(matches(client, "activity_fts", '"later"')).toHaveLength(1);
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
