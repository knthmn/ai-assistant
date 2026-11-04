import { and, eq, gte, isNull, lt, type SQL, sql } from "drizzle-orm";

import {
  MEDIA_SCOPE_ALL,
  type MediaFilter,
  type MediaScope,
} from "@/definitions/media.defn";
import { searchCondition } from "@/server/database/ftsQuery";
import { messageTable } from "@/server/database/message.schema";
import type { SearchIndex } from "@/server/database/searchIndex";

export function scopeFilter(scope: MediaScope): SQL | undefined {
  if (scope === MEDIA_SCOPE_ALL) return undefined;
  return scope === "main"
    ? isNull(messageTable.threadId)
    : eq(messageTable.threadId, scope);
}

export function messageFilter(
  scope: MediaScope,
  filter: Omit<MediaFilter, "query">,
): SQL | undefined {
  return and(
    scopeFilter(scope),
    filter.author === undefined
      ? undefined
      : eq(messageTable.author, filter.author),
    filter.from === undefined
      ? undefined
      : gte(messageTable.createdAt, filter.from),
    filter.to === undefined ? undefined : lt(messageTable.createdAt, filter.to),
  );
}

export function searchFilter(
  search: SearchIndex,
  query: string | undefined,
): SQL | undefined {
  const text = query?.trim() ?? "";
  if (text === "") return undefined;
  return searchCondition(search, text) ?? sql`0`;
}
