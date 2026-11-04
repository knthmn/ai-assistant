import { setImmediate } from "node:timers/promises";

import { and, asc, count, desc, eq, gt, sql } from "drizzle-orm";
import { v7 } from "uuid";

import type { LinkPageDto, LinkQuery } from "@/definitions/link.defn";
import { markdownLinks } from "@/lib/markdownLinks";
import type { Cradle } from "@/server/cradle";
import { messageFilter, searchFilter } from "@/server/database/chatFilters";
import type { Drizzle } from "@/server/database/database";
import { messageTable } from "@/server/database/message.schema";
import {
  messageLinkBackfillTable,
  messageLinkTable,
} from "@/server/database/messageLink.schema";
import { messageLinkSearchIndex } from "@/server/database/searchIndex";

type Transaction = Parameters<Parameters<Drizzle["transaction"]>[0]>[0];

export const LINK_BACKFILL_BATCH_SIZE = 200;
const BACKFILL_ROW_ID = 1;

export function insertMessageLinks(
  db: Drizzle | Transaction,
  messageId: string,
  text: string,
): void {
  const links = markdownLinks(text);
  if (links.length === 0) return;
  db.insert(messageLinkTable)
    .values(
      links.map((link, position) => ({
        id: v7(),
        messageId,
        position,
        url: link.url,
        title: link.title,
        domain: link.domain,
      })),
    )
    .run();
}

export function replaceMessageLinks(
  db: Drizzle | Transaction,
  messageId: string,
  text: string,
): void {
  db.delete(messageLinkTable)
    .where(eq(messageLinkTable.messageId, messageId))
    .run();
  insertMessageLinks(db, messageId, text);
}

const itemColumns = {
  id: messageLinkTable.id,
  url: messageLinkTable.url,
  title: messageLinkTable.title,
  domain: messageLinkTable.domain,
  messageId: messageLinkTable.messageId,
  threadId: messageTable.threadId,
  author: messageTable.author,
  createdAt: messageTable.createdAt,
};

export class LinkService {
  #backfill: Promise<void> | undefined;

  constructor(private deps: Cradle) {}

  public list(query: LinkQuery): LinkPageDto {
    const { database } = this.deps;
    const filter = and(
      messageFilter(query.scope, query),
      searchFilter(messageLinkSearchIndex, query.query),
    );
    const cursor =
      query.before === undefined
        ? undefined
        : database
            .select({
              messageId: messageLinkTable.messageId,
              position: messageLinkTable.position,
            })
            .from(messageLinkTable)
            .where(eq(messageLinkTable.id, query.before))
            .get();
    const page =
      query.before !== undefined && cursor === undefined
        ? []
        : database
            .select(itemColumns)
            .from(messageLinkTable)
            .innerJoin(
              messageTable,
              eq(messageTable.id, messageLinkTable.messageId),
            )
            .where(
              and(
                filter,
                cursor === undefined
                  ? undefined
                  : sql`(${messageLinkTable.messageId}, ${messageLinkTable.position}) < (${cursor.messageId}, ${cursor.position})`,
              ),
            )
            .orderBy(
              desc(messageLinkTable.messageId),
              desc(messageLinkTable.position),
            )
            .limit(query.limit + 1)
            .all();
    const total =
      query.before === undefined
        ? (database
            .select({ value: count() })
            .from(messageLinkTable)
            .innerJoin(
              messageTable,
              eq(messageTable.id, messageLinkTable.messageId),
            )
            .where(filter)
            .get()?.value ?? 0)
        : null;
    const items = page.slice(0, query.limit);
    this.deps.linkPreview.attach([
      ...new Set(items.map((item) => item.messageId)),
    ]);
    const previews = this.deps.linkPreview.forLinks(
      items.map((item) => item.id),
    );
    return {
      items: items.map((item) => ({
        ...item,
        previewId: previews.get(item.id)?.previewId ?? null,
        preview: previews.get(item.id)?.preview ?? null,
      })),
      hasMore: page.length > query.limit,
      total,
    };
  }

  public backfill(): Promise<void> {
    this.#backfill ??= this.#runBackfill().catch((error: unknown) => {
      this.#backfill = undefined;
      this.deps.logger.error(
        { err: error },
        "Could not extract the links of older messages",
      );
    });
    return this.#backfill;
  }

  async #runBackfill(): Promise<void> {
    let processed = 0;
    for (;;) {
      const batch = this.#backfillBatch();
      processed += batch.messages;
      if (batch.done) break;
      await setImmediate();
    }
    if (processed > 0) {
      this.deps.logger.info(
        { messages: processed },
        "Extracted the links of older messages",
      );
    }
  }

  #backfillBatch(): { done: boolean; messages: number } {
    return this.deps.database.transaction((tx) => {
      const state = tx
        .select()
        .from(messageLinkBackfillTable)
        .where(eq(messageLinkBackfillTable.id, BACKFILL_ROW_ID))
        .get();
      if (state?.completedAt != null) return { done: true, messages: 0 };
      const cursor = state?.cursor ?? null;
      const messages = tx
        .select({ id: messageTable.id, text: messageTable.text })
        .from(messageTable)
        .where(cursor === null ? undefined : gt(messageTable.id, cursor))
        .orderBy(asc(messageTable.id))
        .limit(LINK_BACKFILL_BATCH_SIZE)
        .all();
      for (const message of messages) {
        if (hasLinks(tx, message.id)) continue;
        insertMessageLinks(tx, message.id, message.text);
      }
      const done = messages.length < LINK_BACKFILL_BATCH_SIZE;
      const next = {
        cursor: messages.at(-1)?.id ?? cursor,
        completedAt: done ? new Date() : null,
      };
      tx.insert(messageLinkBackfillTable)
        .values({ id: BACKFILL_ROW_ID, ...next })
        .onConflictDoUpdate({ target: messageLinkBackfillTable.id, set: next })
        .run();
      return { done, messages: messages.length };
    });
  }
}

function hasLinks(db: Transaction, messageId: string): boolean {
  return (
    db
      .select({ id: messageLinkTable.id })
      .from(messageLinkTable)
      .where(eq(messageLinkTable.messageId, messageId))
      .limit(1)
      .get() !== undefined
  );
}
