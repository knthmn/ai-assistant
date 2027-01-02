import {
  and,
  asc,
  count,
  desc,
  eq,
  gt,
  gte,
  inArray,
  isNotNull,
  isNull,
  lt,
  max,
  sql,
} from "drizzle-orm";
import { err, ok, type Result } from "neverthrow";
import { v7 } from "uuid";

import type { AttachmentDto } from "@/definitions/attachment.defn";
import {
  type MessageAuthor,
  type MessageDto,
  MESSAGE_EDIT_WINDOW_MS,
  type MessageHistoryPageDto,
  type MessageHistoryQuery,
  type MessageLevel,
  type MessagePageDto,
  type MessageQuery,
  type MessageQuoteDto,
  type MessageReadDto,
  MESSAGE_SEARCH_LIMIT,
  type MessageSearchQuery,
  type MessageSearchResultDto,
  quoteExcerpt,
} from "@/definitions/message.defn";
import {
  MAIN_THREAD,
  type ThreadRef,
  type ThreadTarget,
  threadIdOf,
} from "@/definitions/thread.defn";
import type { Cradle } from "@/server/cradle";
import { attachmentTable } from "@/server/database/attachment.schema";
import { logMessageChanges } from "@/server/database/changeLog";
import {
  inOrder,
  searchCondition,
  searchIds,
} from "@/server/database/ftsQuery";
import {
  messageChangeTable,
  messageTable,
} from "@/server/database/message.schema";
import { messageSearchIndex } from "@/server/database/searchIndex";
import {
  insertMessageLinks,
  replaceMessageLinks,
} from "@/server/services/LinkService";
import { insertThread, unarchiveThread } from "@/server/services/ThreadService";
import type { StagedFile } from "@/server/services/UploadService";
import {
  checkImageReferences,
  type ImageReferenceError,
} from "@/server/uploads/imageReferences";

const CLIENT_SOURCE_PREFIX = "client:";

const messageColumns = {
  id: messageTable.id,
  author: messageTable.author,
  level: messageTable.level,
  text: messageTable.text,
  threadId: messageTable.threadId,
  sourceId: messageTable.sourceId,
  replyToId: messageTable.replyToId,
  createdAt: messageTable.createdAt,
  readAt: messageTable.readAt,
  editedAt: messageTable.editedAt,
};

const attachmentColumns = {
  id: attachmentTable.id,
  messageId: attachmentTable.messageId,
  name: attachmentTable.name,
  size: attachmentTable.size,
  mediaType: attachmentTable.mediaType,
  width: attachmentTable.width,
  height: attachmentTable.height,
};

type MessageRow = Pick<
  typeof messageTable.$inferSelect,
  keyof typeof messageColumns
>;

export type StoredAttachment = AttachmentDto & { messageId: string };

export type MessageEditError =
  | { type: "MESSAGE_NOT_FOUND" }
  | { type: "NOT_ASSISTANT_MESSAGE" }
  | { type: "EDIT_WINDOW_CLOSED" }
  | ImageReferenceError;

export class MessageService {
  constructor(private deps: Cradle) {}

  public append(
    input: {
      author: MessageAuthor;
      level: MessageLevel;
      text: string;
      thread?: ThreadTarget;
      files?: readonly StagedFile[];
      replyToId?: string | undefined;
    } & (
      | { sourceId?: string; clientKey?: never }
      | { clientKey: string; sourceId?: never }
    ),
  ): MessageDto {
    const sourceId =
      input.clientKey === undefined
        ? input.sourceId
        : `${CLIENT_SOURCE_PREFIX}${input.clientKey}`;
    const files = input.files ?? [];
    let threadsChanged = false;
    const inserted = this.deps.database.transaction((tx) => {
      if (
        sourceId !== undefined &&
        tx
          .select({ id: messageTable.id })
          .from(messageTable)
          .where(eq(messageTable.sourceId, sourceId))
          .get() !== undefined
      ) {
        return undefined;
      }
      const target = input.thread ?? MAIN_THREAD;
      const threadId =
        typeof target === "object"
          ? insertThread(tx, {}).id
          : threadIdOf(target);
      if (threadId !== null) {
        threadsChanged = true;
        unarchiveThread(tx, threadId);
      }
      const row = tx
        .insert(messageTable)
        .values({
          id: v7(),
          author: input.author,
          level: input.level,
          text: input.text,
          threadId,
          sourceId: sourceId ?? null,
          replyToId: input.replyToId ?? null,
        })
        .returning(messageColumns)
        .get();
      if (row !== undefined && files.length > 0) {
        tx.insert(attachmentTable)
          .values(
            files.map((file, position) => ({
              id: file.id,
              messageId: row.id,
              position,
              name: file.name,
              mediaType: file.mediaType,
              size: file.size,
              width: file.width,
              height: file.height,
            })),
          )
          .run();
      }
      if (row !== undefined) {
        insertMessageLinks(tx, row.id, row.text);
        logMessageChanges(tx, [row.id]);
      }
      return row;
    });
    if (inserted !== undefined) {
      this.deps.linkPreview.attach([inserted.id]);
      const message = this.#toDto(inserted);
      this.deps.chatEvents.publish("chat", { type: "messageAdded" });
      if (threadsChanged || message.author === "assistant") {
        this.deps.chatEvents.publish("chat", { type: "threads" });
      }
      if (message.author === "assistant") {
        this.deps.push.notifyMessage(message).catch((error: unknown) => {
          this.deps.logger.error(
            { err: error, messageId: message.id },
            "Could not send the push notifications",
          );
        });
      }
      return message;
    }
    if (sourceId === undefined) {
      throw new Error("Message insert returned no row");
    }
    if (files.length > 0) {
      this.deps.upload.discard(files).catch((error: unknown) => {
        this.deps.logger.error(
          { err: error },
          "Could not remove the files of a duplicate message",
        );
      });
    }

    const existing = this.findBySourceId(sourceId);
    if (existing === undefined) {
      throw new Error(`No message with source ${sourceId}`);
    }
    return existing;
  }

  public editAssistantText(input: {
    id: string;
    text: string;
  }): Result<{ changed: boolean }, MessageEditError> {
    const edited = this.deps.database.transaction(
      (tx): Result<{ changed: boolean }, MessageEditError> => {
        const row = tx
          .select(messageColumns)
          .from(messageTable)
          .where(eq(messageTable.id, input.id))
          .get();
        if (row === undefined) return err({ type: "MESSAGE_NOT_FOUND" });
        if (row.author !== "assistant") {
          return err({ type: "NOT_ASSISTANT_MESSAGE" });
        }
        if (row.text === input.text) return ok({ changed: false });
        const now = Date.now();
        if (now - row.createdAt.getTime() > MESSAGE_EDIT_WINDOW_MS) {
          return err({ type: "EDIT_WINDOW_CLOSED" });
        }
        const files = tx
          .select({
            name: attachmentTable.name,
            mediaType: attachmentTable.mediaType,
          })
          .from(attachmentTable)
          .where(eq(attachmentTable.messageId, row.id))
          .all();
        const invalid = checkImageReferences(input.text, files);
        if (invalid !== undefined) return err(invalid);
        tx.update(messageTable)
          .set({ text: input.text, editedAt: new Date(now) })
          .where(eq(messageTable.id, row.id))
          .run();
        replaceMessageLinks(tx, row.id, input.text);
        logMessageChanges(tx, [row.id]);
        return ok({ changed: true });
      },
    );
    if (edited.isOk() && edited.value.changed) {
      this.deps.linkPreview.attach([input.id]);
      this.deps.chatEvents.publish("chat", {
        type: "updated",
        messageId: input.id,
      });
    }
    return edited;
  }

  public recentlyEdited(since: Date, limit: number): MessageDto[] {
    return this.#withFiles(
      this.deps.database
        .select(messageColumns)
        .from(messageTable)
        .where(gte(messageTable.editedAt, since))
        .orderBy(desc(messageTable.editedAt))
        .limit(limit)
        .all(),
    );
  }

  public markRead(ids: readonly string[], readAt = new Date()): void {
    if (ids.length === 0) return;
    const marked = this.deps.database.transaction((tx) => {
      const rows = tx
        .update(messageTable)
        .set({ readAt })
        .where(
          and(
            inArray(messageTable.id, [...ids]),
            eq(messageTable.author, "user"),
            isNull(messageTable.readAt),
          ),
        )
        .returning({ id: messageTable.id })
        .all();
      if (rows.length > 0) {
        logMessageChanges(
          tx,
          rows.map((row) => row.id),
        );
      }
      return rows;
    });
    if (marked.length === 0) return;
    this.deps.chatEvents.publish("chat", {
      type: "read",
      messages: marked.map((row) => ({ id: row.id, readAt })),
    });
  }

  public recentlyRead(limit: number): MessageReadDto[] {
    return this.deps.database
      .select({ id: messageTable.id, readAt: messageTable.readAt })
      .from(messageTable)
      .where(
        and(eq(messageTable.author, "user"), isNotNull(messageTable.readAt)),
      )
      .orderBy(desc(messageTable.id))
      .limit(limit)
      .all()
      .flatMap((row) =>
        row.readAt === null ? [] : [{ id: row.id, readAt: row.readAt }],
      );
  }

  public exists(id: string): boolean {
    return (
      this.deps.database
        .select({ id: messageTable.id })
        .from(messageTable)
        .where(eq(messageTable.id, id))
        .get() !== undefined
    );
  }

  public findByClientKey(clientKey: string): MessageDto | undefined {
    return this.findBySourceId(`${CLIENT_SOURCE_PREFIX}${clientKey}`);
  }

  public findBySourceId(sourceId: string): MessageDto | undefined {
    const row = this.deps.database
      .select(messageColumns)
      .from(messageTable)
      .where(eq(messageTable.sourceId, sourceId))
      .get();
    return row === undefined ? undefined : this.#toDto(row);
  }

  public findAttachment(id: string): StoredAttachment | undefined {
    return this.deps.database
      .select(attachmentColumns)
      .from(attachmentTable)
      .where(eq(attachmentTable.id, id))
      .get();
  }

  public setAttachmentSize(
    id: string,
    size: { width: number; height: number },
  ): void {
    this.deps.database.transaction((tx) => {
      const row = tx
        .update(attachmentTable)
        .set(size)
        .where(eq(attachmentTable.id, id))
        .returning({ messageId: attachmentTable.messageId })
        .get();
      if (row !== undefined) logMessageChanges(tx, [row.messageId]);
    });
  }

  public list(
    query: Omit<MessageQuery, "thread"> & { thread?: ThreadRef },
  ): MessagePageDto {
    const rows = this.deps.database
      .select(messageColumns)
      .from(messageTable)
      .where(
        and(
          threadFilter(query.thread ?? MAIN_THREAD),
          query.before === undefined
            ? undefined
            : lt(messageTable.id, query.before),
        ),
      )
      .orderBy(desc(messageTable.id))
      .limit(query.limit + 1)
      .all();
    const page = rows.slice(0, query.limit);
    this.deps.linkPreview.attach(page.map((row) => row.id));

    return {
      messages: this.#withFiles(page),
      hasMore: rows.length > query.limit,
    };
  }

  public history(query: MessageHistoryQuery): MessageHistoryPageDto {
    const revision = this.revision();
    const rows = this.deps.database
      .select(messageColumns)
      .from(messageTable)
      .where(
        query.before === undefined
          ? undefined
          : lt(messageTable.id, query.before),
      )
      .orderBy(desc(messageTable.id))
      .limit(query.limit + 1)
      .all();
    return {
      messages: this.#withFiles(rows.slice(0, query.limit)),
      hasMore: rows.length > query.limit,
      revision,
    };
  }

  public revision(): number {
    return (
      this.deps.database
        .select({ revision: max(messageChangeTable.revision) })
        .from(messageChangeTable)
        .get()?.revision ?? 0
    );
  }

  public changesAfter(
    revision: number,
    limit: number,
  ): { messages: MessageDto[]; revision: number } {
    const changes = this.deps.database
      .select()
      .from(messageChangeTable)
      .where(gt(messageChangeTable.revision, revision))
      .orderBy(asc(messageChangeTable.revision))
      .limit(limit)
      .all();
    return {
      messages: this.listByIds(changes.map((change) => change.messageId)),
      revision: changes.at(-1)?.revision ?? revision,
    };
  }

  public listAfter(after: string | undefined, limit: number): MessageDto[] {
    return this.#withFiles(
      this.deps.database
        .select(messageColumns)
        .from(messageTable)
        .where(after === undefined ? undefined : gt(messageTable.id, after))
        .orderBy(asc(messageTable.id))
        .limit(limit)
        .all(),
    );
  }

  public listByIds(ids: readonly string[]): MessageDto[] {
    if (ids.length === 0) return [];
    return this.#withFiles(
      this.deps.database
        .select(messageColumns)
        .from(messageTable)
        .where(inArray(messageTable.id, [...ids]))
        .orderBy(asc(messageTable.id))
        .all(),
    );
  }

  public search(query: {
    text: string;
    thread?: ThreadRef | undefined;
    after?: Date | undefined;
    before?: Date | undefined;
    limit: number;
  }): MessageDto[] {
    const { database } = this.deps;
    const ids = searchIds(database, messageSearchIndex, {
      filter: sql.join(
        [
          sql`1`,
          ...(query.thread === undefined ? [] : [threadFilter(query.thread)]),
          ...(query.after === undefined
            ? []
            : [sql`message.created_at >= ${query.after.getTime()}`]),
          ...(query.before === undefined
            ? []
            : [sql`message.created_at < ${query.before.getTime()}`]),
        ],
        sql` AND `,
      ),
      query: query.text,
      limit: query.limit,
    });
    if (ids.length === 0) return [];
    return inOrder(
      ids,
      this.#withFiles(
        database
          .select(messageColumns)
          .from(messageTable)
          .where(inArray(messageTable.id, ids))
          .all(),
      ),
    );
  }

  public findInThread(query: MessageSearchQuery): MessageSearchResultDto {
    const { database } = this.deps;
    const condition = searchCondition(messageSearchIndex, query.query);
    if (condition === undefined) return { ids: [], total: 0 };
    const filter = and(threadFilter(query.scope), condition);
    const ids = database
      .select({ id: messageTable.id })
      .from(messageTable)
      .where(filter)
      .orderBy(desc(messageTable.id))
      .limit(MESSAGE_SEARCH_LIMIT)
      .all()
      .map((row) => row.id);
    const total =
      ids.length < MESSAGE_SEARCH_LIMIT
        ? ids.length
        : (database
            .select({ value: count() })
            .from(messageTable)
            .where(filter)
            .get()?.value ?? 0);
    return { ids, total };
  }

  #withFiles(rows: MessageRow[]): MessageDto[] {
    const files = new Map<string, AttachmentDto[]>();
    if (rows.length > 0) {
      const attachments = this.deps.database
        .select(attachmentColumns)
        .from(attachmentTable)
        .where(
          inArray(
            attachmentTable.messageId,
            rows.map((row) => row.id),
          ),
        )
        .orderBy(asc(attachmentTable.messageId), asc(attachmentTable.position))
        .all();
      for (const { messageId, ...attachment } of attachments) {
        const list = files.get(messageId) ?? [];
        list.push(attachment);
        files.set(messageId, list);
      }
    }
    const cards = this.deps.linkPreview.cards(rows.map((row) => row.id));
    const quotes = this.#quotes(rows);
    return rows.map(({ sourceId, replyToId, ...row }) => ({
      ...row,
      clientKey: sourceId?.startsWith(CLIENT_SOURCE_PREFIX)
        ? sourceId.slice(CLIENT_SOURCE_PREFIX.length)
        : null,
      files: files.get(row.id) ?? [],
      linkCard: cards.get(row.id) ?? null,
      replyTo: replyToId === null ? null : (quotes.get(replyToId) ?? null),
    }));
  }

  #quotes(rows: MessageRow[]): Map<string, MessageQuoteDto> {
    const ids = [...new Set(rows.flatMap((row) => row.replyToId ?? []))];
    const quotes = new Map<string, MessageQuoteDto>();
    if (ids.length === 0) return quotes;
    const { database } = this.deps;
    const firstFiles = new Map(
      database
        .select(attachmentColumns)
        .from(attachmentTable)
        .where(
          and(
            inArray(attachmentTable.messageId, ids),
            eq(attachmentTable.position, 0),
          ),
        )
        .all()
        .map(({ messageId, ...file }) => [messageId, file]),
    );
    for (const row of database
      .select({
        id: messageTable.id,
        author: messageTable.author,
        text: messageTable.text,
        threadId: messageTable.threadId,
      })
      .from(messageTable)
      .where(inArray(messageTable.id, ids))
      .all()) {
      quotes.set(row.id, {
        id: row.id,
        author: row.author,
        excerpt: quoteExcerpt(row.text),
        threadId: row.threadId,
        file: firstFiles.get(row.id) ?? null,
      });
    }
    return quotes;
  }

  #toDto(row: MessageRow): MessageDto {
    const [message] = this.#withFiles([row]);
    if (message === undefined) {
      throw new Error(`No message with id ${row.id}`);
    }
    return message;
  }
}

function threadFilter(thread: ThreadRef) {
  const threadId = threadIdOf(thread);
  return threadId === null
    ? isNull(messageTable.threadId)
    : eq(messageTable.threadId, threadId);
}
