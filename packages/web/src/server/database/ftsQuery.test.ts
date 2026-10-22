import { DatabaseSync } from "node:sqlite";

import { describe, expect, it } from "vite-plus/test";

import { splitSearchTerms } from "@/server/database/ftsQuery";

describe("splitSearchTerms", () => {
  function search(query: string, rows: string[]): string[] {
    const client = new DatabaseSync(":memory:");
    client.exec(
      "CREATE VIRTUAL TABLE t USING fts5(body, tokenize = 'trigram')",
    );
    const insert = client.prepare("INSERT INTO t (body) VALUES (?)");
    for (const row of rows) insert.run(row);
    const { match } = splitSearchTerms(query);
    if (match === undefined) return [];
    return client
      .prepare("SELECT body FROM t WHERE t MATCH ? ORDER BY rank")
      .all(match)
      .map((row) => String(row["body"]));
  }

  it("matches any indexed term", () => {
    expect(
      search("dentist tuesday", [
        "dentist on friday",
        "lunch tuesday",
        "gym",
      ]).sort(),
    ).toEqual(["dentist on friday", "lunch tuesday"]);
  });

  it("sends two-character terms to LIKE and drops single characters", () => {
    expect(splitSearchTerms("a 田中 dentist")).toEqual({
      match: '"dentist"',
      like: ["田中"],
    });
    expect(splitSearchTerms("a to")).toEqual({
      match: undefined,
      like: ["to"],
    });
    expect(splitSearchTerms("a %")).toEqual({
      match: undefined,
      like: ["a", "%"],
    });
  });

  it("matches Japanese text", () => {
    expect(search("歯医者", ["明日は歯医者の予約", "会議"])).toEqual([
      "明日は歯医者の予約",
    ]);
  });

  it("treats operators and quotes as text", () => {
    expect(search("NEAR( foo* AND", ["foo bar", "near( it"])).toEqual([
      "near( it",
    ]);
    expect(search('"hi"', ['he said "hi" there'])).toEqual([
      'he said "hi" there',
    ]);
  });
});
