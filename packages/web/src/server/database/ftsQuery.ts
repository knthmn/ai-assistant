import { sql, type SQL } from "drizzle-orm";

import type { Drizzle } from "@/server/database/database";
import { columnValues, type SearchIndex } from "@/server/database/searchIndex";

const TRIGRAM_MIN_LENGTH = 3;

type SearchTerms = { match: string | undefined; like: string[] };

export function splitSearchTerms(query: string): SearchTerms {
  const terms = query.split(/\s+/u).filter((term) => term !== "");
  const indexed = terms.filter(
    (term) => Array.from(term).length >= TRIGRAM_MIN_LENGTH,
  );
  const short = terms.filter(
    (term) => Array.from(term).length < TRIGRAM_MIN_LENGTH,
  );
  const meaningful = short.filter((term) => Array.from(term).length > 1);
  return {
    match:
      indexed.length === 0
        ? undefined
        : indexed.map((term) => `"${term.replaceAll('"', '""')}"`).join(" OR "),
    like: indexed.length === 0 && meaningful.length === 0 ? short : meaningful,
  };
}

function likeTerm(text: SQL, term: string): SQL {
  return sql`${text} LIKE ${`%${term.replace(/[\\%_]/gu, (character) => `\\${character}`)}%`} ESCAPE '\\'`;
}

export function searchIds(
  database: Drizzle,
  search: SearchIndex,
  options: { filter: SQL; query: string; limit: number },
): string[] {
  const { table, index, key } = search;
  const { filter, limit } = options;
  const text = sql.raw(`(${columnValues(search, table).join(" || ' ' || ")})`);
  const terms = splitSearchTerms(options.query);
  const ids: string[] = [];
  if (terms.match !== undefined) {
    ids.push(
      ...database
        .all<{ id: string }>(
          sql`SELECT ${sql.identifier(table)}.id AS id FROM ${sql.identifier(index)} JOIN ${sql.identifier(table)} ON ${sql.identifier(table)}.id = ${sql.identifier(index)}.${sql.identifier(key)} WHERE ${sql.identifier(index)} MATCH ${terms.match} AND ${filter} ORDER BY ${sql.identifier(index)}.rank, ${sql.identifier(table)}.id DESC LIMIT ${limit}`,
        )
        .map((row) => row.id),
    );
  }
  if (terms.like.length > 0 && ids.length < limit) {
    const found = new Set(ids);
    const like = sql.join(
      terms.like.map((term) => likeTerm(text, term)),
      sql` OR `,
    );
    for (const row of database.all<{ id: string }>(
      sql`SELECT id FROM ${sql.identifier(table)} WHERE (${like}) AND ${filter} ORDER BY id DESC LIMIT ${limit + ids.length}`,
    )) {
      if (!found.has(row.id)) ids.push(row.id);
    }
  }
  return ids.slice(0, limit);
}

export function searchCondition(
  search: SearchIndex,
  query: string,
): SQL | undefined {
  const { table, index, key } = search;
  const terms = splitSearchTerms(query);
  const text = sql.raw(`(${columnValues(search, table).join(" || ' ' || ")})`);
  const conditions = [
    ...(terms.match === undefined
      ? []
      : [
          sql`${sql.identifier(table)}.id IN (SELECT ${sql.identifier(key)} FROM ${sql.identifier(index)} WHERE ${sql.identifier(index)} MATCH ${terms.match})`,
        ]),
    ...terms.like.map((term) => likeTerm(text, term)),
  ];
  return conditions.length === 0
    ? undefined
    : sql`(${sql.join(conditions, sql` OR `)})`;
}

export function inOrder<T extends { id: string }>(
  ids: readonly string[],
  rows: readonly T[],
): T[] {
  const byId = new Map(rows.map((row) => [row.id, row]));
  return ids.flatMap((id) => {
    const row = byId.get(id);
    return row === undefined ? [] : [row];
  });
}
