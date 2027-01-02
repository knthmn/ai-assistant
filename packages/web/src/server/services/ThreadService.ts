import {
  and,
  desc,
  eq,
  inArray,
  isNotNull,
  isNull,
  type SQL,
  sql,
} from "drizzle-orm";
import { err, ok, type Result } from "neverthrow";
import { v7 } from "uuid";

import {
  MAIN_THREAD,
  normalizeThreadTitle,
  type ThreadRef,
  type ThreadSummaryDto,
  threadIdOf,
  threadRefOf,
} from "@/definitions/thread.defn";
import type { Cradle } from "@/server/cradle";
import { chatMainTable } from "@/server/database/chatMain.schema";
import { chatThreadTable } from "@/server/database/chatThread.schema";
import type { Drizzle } from "@/server/database/database";
import { messageTable } from "@/server/database/message.schema";

type Transaction = Parameters<Parameters<Drizzle["transaction"]>[0]>[0];
type DatabaseScope = Drizzle | Transaction;

const MAIN_ROW_ID = "main";

function isUnread(
  lastAssistantId: string | null | undefined,
  readUpToId: string | null | undefined,
): boolean {
  return (
    lastAssistantId != null &&
    (readUpToId == null || lastAssistantId > readUpToId)
  );
}

type ThreadNotFound = { type: "THREAD_NOT_FOUND" };
export type ThreadError =
  | ThreadNotFound
  | { type: "MESSAGE_NOT_FOUND"; data: { ids: string[] } };

type MoveTarget = ThreadRef | { new: { title?: string | undefined } };

export type MoveResult = {
  to: string | null;
  moved: { id: string; from: string | null }[];
};

export function insertThread(
  db: DatabaseScope,
  input: { title?: string | undefined; sourceId?: string | undefined },
): { id: string; created: boolean } {
  const row = db
    .insert(chatThreadTable)
    .values({
      id: v7(),
      title: normalizeThreadTitle(input.title ?? ""),
      sourceId: input.sourceId ?? null,
    })
    .onConflictDoNothing({ target: chatThreadTable.sourceId })
    .returning({ id: chatThreadTable.id })
    .get();
  if (row !== undefined) return { id: row.id, created: true };
  if (input.sourceId === undefined) {
    throw new Error("Thread insert returned no row");
  }
  const existing = db
    .select({ id: chatThreadTable.id })
    .from(chatThreadTable)
    .where(eq(chatThreadTable.sourceId, input.sourceId))
    .get();
  if (existing === undefined) {
    throw new Error(`No thread with source ${input.sourceId}`);
  }
  return { id: existing.id, created: false };
}

export function unarchiveThread(db: DatabaseScope, id: string): boolean {
  const row = db
    .update(chatThreadTable)
    .set({ archivedAt: null })
    .where(
      and(eq(chatThreadTable.id, id), isNotNull(chatThreadTable.archivedAt)),
    )
    .returning({ id: chatThreadTable.id })
    .get();
  return row !== undefined;
}

const summaryColumns = {
  id: chatThreadTable.id,
  title: chatThreadTable.title,
  archivedAt: chatThreadTable.archivedAt,
  createdAt: chatThreadTable.createdAt,
  readUpToId: chatThreadTable.readUpToId,
  firstMessageId: sql<string | null>`min(${messageTable.id})`,
  lastMessageId: sql<string | null>`max(${messageTable.id})`,
  lastMessageAt: sql<number | null>`max(${messageTable.createdAt})`,
  messageCount: sql<number>`count(${messageTable.id})`,
  lastAssistantId: sql<
    string | null
  >`max(case when ${messageTable.author} = 'assistant' then ${messageTable.id} end)`,
};

type SummaryRow = {
  id: string;
  title: string;
  archivedAt: Date | null;
  createdAt: Date;
  readUpToId: string | null;
  firstMessageId: string | null;
  lastMessageId: string | null;
  lastMessageAt: number | null;
  messageCount: number;
  lastAssistantId: string | null;
};

export class ThreadService {
  constructor(private deps: Cradle) {}

  public create(input: {
    title?: string | undefined;
    sourceId?: string | undefined;
  }): ThreadSummaryDto {
    const { id, created } = insertThread(this.deps.database, input);
    if (created) this.#publishThreads();
    const summary = this.get(id);
    if (summary === undefined) throw new Error(`No thread with id ${id}`);
    return summary;
  }

  public exists(id: string): boolean {
    return (
      this.deps.database
        .select({ id: chatThreadTable.id })
        .from(chatThreadTable)
        .where(eq(chatThreadTable.id, id))
        .get() !== undefined
    );
  }

  public get(id: string): ThreadSummaryDto | undefined {
    const [summary] = this.#summaries(eq(chatThreadTable.id, id));
    return summary;
  }

  public list(query: { archived?: boolean | undefined }): ThreadSummaryDto[] {
    return this.#summaries(
      query.archived === undefined
        ? undefined
        : query.archived
          ? isNotNull(chatThreadTable.archivedAt)
          : isNull(chatThreadTable.archivedAt),
    ).sort(byActivity);
  }

  public search(query: string, limit: number): ThreadSummaryDto[] {
    const pattern = `%${query.replaceAll(/[\\%_]/g, (char) => `\\${char}`)}%`;
    return this.#summaries(
      sql`${chatThreadTable.title} like ${pattern} escape '\\'`,
    )
      .sort(byActivity)
      .slice(0, limit);
  }

  public update(
    id: string,
    input: {
      title?: string | undefined;
      archived?: boolean | undefined;
    },
  ): Result<ThreadSummaryDto, ThreadNotFound> {
    const changes: Partial<typeof chatThreadTable.$inferInsert> = {};
    if (input.title !== undefined) {
      changes.title = normalizeThreadTitle(input.title);
    }
    if (input.archived !== undefined) {
      changes.archivedAt = input.archived ? new Date() : null;
    }
    const db = this.deps.database;
    const row =
      Object.keys(changes).length === 0
        ? db
            .select({ id: chatThreadTable.id })
            .from(chatThreadTable)
            .where(eq(chatThreadTable.id, id))
            .get()
        : db
            .update(chatThreadTable)
            .set(changes)
            .where(
              input.archived === true
                ? and(
                    eq(chatThreadTable.id, id),
                    isNull(chatThreadTable.archivedAt),
                  )
                : eq(chatThreadTable.id, id),
            )
            .returning({ id: chatThreadTable.id })
            .get();
    if (row === undefined && !this.exists(id)) {
      return err({ type: "THREAD_NOT_FOUND" });
    }
    this.#publishThreads();
    const summary = this.get(id);
    if (summary === undefined) return err({ type: "THREAD_NOT_FOUND" });
    return ok(summary);
  }

  public markRead(
    ref: ThreadRef,
    upToId: string,
  ): Result<void, ThreadNotFound> {
    const db = this.deps.database;
    if (ref === MAIN_THREAD) {
      const row = db
        .insert(chatMainTable)
        .values({ id: MAIN_ROW_ID, readUpToId: upToId })
        .onConflictDoUpdate({
          target: chatMainTable.id,
          set: { readUpToId: upToId },
          setWhere: sql`${chatMainTable.readUpToId} is null or ${chatMainTable.readUpToId} < ${upToId}`,
        })
        .returning({ id: chatMainTable.id })
        .get();
      if (row !== undefined) this.#publishThreads();
      return ok(undefined);
    }
    const row = db
      .update(chatThreadTable)
      .set({ readUpToId: upToId })
      .where(
        and(
          eq(chatThreadTable.id, ref),
          sql`(${chatThreadTable.readUpToId} is null or ${chatThreadTable.readUpToId} < ${upToId})`,
        ),
      )
      .returning({ id: chatThreadTable.id })
      .get();
    if (row === undefined) {
      return this.exists(ref)
        ? ok(undefined)
        : err({ type: "THREAD_NOT_FOUND" });
    }
    this.#publishThreads();
    return ok(undefined);
  }

  public mainUnread(): boolean {
    const db = this.deps.database;
    const last = db
      .select({ id: messageTable.id })
      .from(messageTable)
      .where(
        and(
          isNull(messageTable.threadId),
          eq(messageTable.author, "assistant"),
        ),
      )
      .orderBy(desc(messageTable.id))
      .limit(1)
      .get()?.id;
    return isUnread(last, this.mainReadUpToId());
  }

  public mainReadUpToId(): string | null {
    return (
      this.deps.database
        .select({ readUpToId: chatMainTable.readUpToId })
        .from(chatMainTable)
        .where(eq(chatMainTable.id, MAIN_ROW_ID))
        .get()?.readUpToId ?? null
    );
  }

  public locate(messageId: string): { threadId: string | null } | undefined {
    return this.deps.database
      .select({ threadId: messageTable.threadId })
      .from(messageTable)
      .where(eq(messageTable.id, messageId))
      .get();
  }

  public threadIdsOf(
    messageIds: readonly string[],
  ): Map<string, string | null> {
    if (messageIds.length === 0) return new Map();
    return new Map(
      this.deps.database
        .select({ id: messageTable.id, threadId: messageTable.threadId })
        .from(messageTable)
        .where(inArray(messageTable.id, [...messageIds]))
        .all()
        .map(({ id, threadId }) => [id, threadId]),
    );
  }

  public move(
    messageIds: readonly string[],
    target: MoveTarget,
    options: { sourceId?: string } = {},
  ): Result<MoveResult, ThreadError> {
    const ids = [...new Set(messageIds)];
    const result = this.deps.database.transaction(
      (tx): Result<MoveResult & { created: boolean }, ThreadError> => {
        const rows =
          ids.length === 0
            ? []
            : tx
                .select({
                  id: messageTable.id,
                  threadId: messageTable.threadId,
                })
                .from(messageTable)
                .where(inArray(messageTable.id, ids))
                .all();
        if (rows.length !== ids.length) {
          const found = new Set(rows.map((row) => row.id));
          return err({
            type: "MESSAGE_NOT_FOUND",
            data: { ids: ids.filter((id) => !found.has(id)) },
          });
        }
        let to: string | null;
        let created = false;
        if (typeof target === "object") {
          const thread = insertThread(tx, {
            title: target.new.title,
            sourceId: options.sourceId,
          });
          to = thread.id;
          created = thread.created;
        } else {
          to = threadIdOf(target);
          if (
            to !== null &&
            tx
              .select({ id: chatThreadTable.id })
              .from(chatThreadTable)
              .where(eq(chatThreadTable.id, to))
              .get() === undefined
          ) {
            return err({ type: "THREAD_NOT_FOUND" });
          }
        }
        const moved = rows
          .filter((row) => row.threadId !== to)
          .map((row) => ({ id: row.id, from: row.threadId }));
        if (moved.length > 0) {
          tx.update(messageTable)
            .set({ threadId: to })
            .where(
              inArray(
                messageTable.id,
                moved.map((row) => row.id),
              ),
            )
            .run();
          if (to !== null) unarchiveThread(tx, to);
        }
        return ok({ to, moved, created });
      },
    );
    if (result.isErr()) return err(result.error);
    const { to, moved, created } = result.value;
    if (moved.length > 0) {
      this.deps.chatEvents.publish("chat", {
        type: "moved",
        messageIds: moved.map((row) => row.id),
        from: [...new Set(moved.map((row) => threadRefOf(row.from)))],
        to: threadRefOf(to),
      });
    }
    if (moved.length > 0 || created) this.#publishThreads();
    return ok({ to, moved });
  }

  #publishThreads() {
    this.deps.chatEvents.publish("chat", { type: "threads" });
  }

  #summaries(where: SQL | undefined): ThreadSummaryDto[] {
    const rows: SummaryRow[] = this.deps.database
      .select(summaryColumns)
      .from(chatThreadTable)
      .leftJoin(messageTable, eq(messageTable.threadId, chatThreadTable.id))
      .where(where)
      .groupBy(chatThreadTable.id)
      .all();
    return rows.map((row) => ({
      id: row.id,
      title: row.title,
      archivedAt: row.archivedAt,
      createdAt: row.createdAt,
      firstMessageId: row.firstMessageId,
      lastMessageId: row.lastMessageId,
      lastMessageAt:
        row.lastMessageAt === null ? null : new Date(row.lastMessageAt),
      messageCount: row.messageCount,
      unread: isUnread(row.lastAssistantId, row.readUpToId),
      readUpToId: row.readUpToId,
    }));
  }
}

function activityKey(summary: ThreadSummaryDto): string {
  const last = summary.lastMessageId ?? "";
  return last > summary.id ? last : summary.id;
}

function byActivity(a: ThreadSummaryDto, b: ThreadSummaryDto): number {
  const left = activityKey(a);
  const right = activityKey(b);
  return left === right ? 0 : left < right ? 1 : -1;
}
