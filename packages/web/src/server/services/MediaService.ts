import {
  and,
  asc,
  count,
  desc,
  eq,
  inArray,
  isNull,
  like,
  not,
  or,
  type SQL,
  sql,
} from "drizzle-orm";
import { err, ok, type Result } from "neverthrow";

import {
  ATTACHMENT_KIND_TYPES,
  type AttachmentKind,
  attachmentKinds,
  type KnownAttachmentKind,
} from "@/definitions/attachment.defn";
import {
  MEDIA_SCOPE_ALL,
  type MediaItemDto,
  mediaExcerpt,
  type MediaPageDto,
  type MediaQuery,
  type MediaScope,
} from "@/definitions/media.defn";
import { threadRefOf } from "@/definitions/thread.defn";
import type { Cradle } from "@/server/cradle";
import { attachmentTable } from "@/server/database/attachment.schema";
import { messageTable } from "@/server/database/message.schema";

export type MediaError = { type: "ATTACHMENT_NOT_FOUND" };

type OrderKey = { messageId: string; position: number };

const itemColumns = {
  id: attachmentTable.id,
  name: attachmentTable.name,
  size: attachmentTable.size,
  mediaType: attachmentTable.mediaType,
  width: attachmentTable.width,
  height: attachmentTable.height,
  position: attachmentTable.position,
  messageId: attachmentTable.messageId,
  threadId: messageTable.threadId,
  author: messageTable.author,
  createdAt: messageTable.createdAt,
  text: messageTable.text,
};

function knownKindFilter(kind: KnownAttachmentKind): SQL {
  const { types, prefixes } = ATTACHMENT_KIND_TYPES[kind];
  const conditions = [
    ...(types.length > 0 ? [inArray(attachmentTable.mediaType, types)] : []),
    ...prefixes.map((prefix) => like(attachmentTable.mediaType, `${prefix}%`)),
  ];
  return or(...conditions) ?? sql`0`;
}

function kindFilter(kind: AttachmentKind): SQL {
  if (kind !== "other") return knownKindFilter(kind);
  const known = or(
    ...attachmentKinds
      .filter((entry) => entry !== "other")
      .map(knownKindFilter),
  );
  return (known === undefined ? undefined : not(known)) ?? sql`1`;
}

function scopeFilter(scope: MediaScope): SQL | undefined {
  if (scope === MEDIA_SCOPE_ALL) return undefined;
  return scope === "main"
    ? isNull(messageTable.threadId)
    : eq(messageTable.threadId, scope);
}

function orderBefore(key: OrderKey): SQL {
  return sql`(${attachmentTable.messageId}, ${attachmentTable.position}) < (${key.messageId}, ${key.position})`;
}

function orderAfter(key: OrderKey, inclusive = false): SQL {
  return inclusive
    ? sql`(${attachmentTable.messageId}, ${attachmentTable.position}) >= (${key.messageId}, ${key.position})`
    : sql`(${attachmentTable.messageId}, ${attachmentTable.position}) > (${key.messageId}, ${key.position})`;
}

export class MediaService {
  constructor(private deps: Cradle) {}

  public list(query: MediaQuery): Result<MediaPageDto, MediaError> {
    const cursorId = query.around ?? query.before ?? query.after;
    const cursor =
      cursorId === undefined ? undefined : this.#find(cursorId, undefined);
    if (cursorId !== undefined && cursor === undefined) {
      return err({ type: "ATTACHMENT_NOT_FOUND" });
    }
    const scope: MediaScope =
      query.scope ?? threadRefOf(cursor?.threadId ?? null);
    const filter = and(
      scopeFilter(scope),
      query.kinds === undefined
        ? undefined
        : or(...query.kinds.map(kindFilter)),
    );
    if (
      query.around !== undefined &&
      this.#find(query.around, filter) === undefined
    ) {
      return err({ type: "ATTACHMENT_NOT_FOUND" });
    }

    const total = this.#count(filter);
    const items = this.#page(query, cursor, filter);
    const first = items[0];
    const offset =
      first === undefined
        ? query.after === undefined
          ? 0
          : total
        : this.#count(and(filter, orderBefore(first)));
    return ok({
      scope,
      items: items.map(({ position: _position, text, ...item }) => ({
        ...item,
        excerpt: mediaExcerpt(text),
      })),
      offset,
      total,
    });
  }

  #page(
    query: MediaQuery,
    cursor: OrderKey | undefined,
    filter: SQL | undefined,
  ): (Omit<MediaItemDto, "excerpt"> & { position: number; text: string })[] {
    const { limit } = query;
    if (cursor === undefined) {
      return this.#select(filter, "desc", limit).reverse();
    }
    if (query.before !== undefined) {
      return this.#select(
        and(filter, orderBefore(cursor)),
        "desc",
        limit,
      ).reverse();
    }
    if (query.after !== undefined) {
      return this.#select(and(filter, orderAfter(cursor)), "asc", limit);
    }
    const older = this.#select(and(filter, orderBefore(cursor)), "desc", limit);
    const newer = this.#select(
      and(filter, orderAfter(cursor, true)),
      "asc",
      limit,
    );
    const olderCount = Math.min(
      older.length,
      Math.max(Math.floor((limit - 1) / 2), limit - newer.length),
    );
    return [
      ...older.slice(0, olderCount).reverse(),
      ...newer.slice(0, limit - olderCount),
    ];
  }

  #select(where: SQL | undefined, direction: "asc" | "desc", limit: number) {
    const order = direction === "asc" ? asc : desc;
    return this.deps.database
      .select(itemColumns)
      .from(attachmentTable)
      .innerJoin(messageTable, eq(messageTable.id, attachmentTable.messageId))
      .where(where)
      .orderBy(
        order(attachmentTable.messageId),
        order(attachmentTable.position),
      )
      .limit(limit)
      .all();
  }

  #count(where: SQL | undefined): number {
    return (
      this.deps.database
        .select({ value: count() })
        .from(attachmentTable)
        .innerJoin(messageTable, eq(messageTable.id, attachmentTable.messageId))
        .where(where)
        .get()?.value ?? 0
    );
  }

  #find(
    id: string,
    filter: SQL | undefined,
  ): (OrderKey & { threadId: string | null }) | undefined {
    return this.deps.database
      .select({
        messageId: attachmentTable.messageId,
        position: attachmentTable.position,
        threadId: messageTable.threadId,
      })
      .from(attachmentTable)
      .innerJoin(messageTable, eq(messageTable.id, attachmentTable.messageId))
      .where(and(eq(attachmentTable.id, id), filter))
      .get();
  }
}
