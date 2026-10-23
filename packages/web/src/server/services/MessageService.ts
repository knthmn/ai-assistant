import { asc, desc, eq, gt, inArray, lt, sql } from "drizzle-orm";
import { v7 } from "uuid";

import type { AttachmentDto } from "@/definitions/attachment.defn";
import type {
  MessageAuthor,
  MessageDto,
  MessageLevel,
  MessagePageDto,
  MessageQuery,
} from "@/definitions/message.defn";
import type { Cradle } from "@/server/cradle";
import { attachmentTable } from "@/server/database/attachment.schema";
import { inOrder, searchIds } from "@/server/database/ftsQuery";
import { messageTable } from "@/server/database/message.schema";
import { messageSearchIndex } from "@/server/database/searchIndex";
import type { StagedFile } from "@/server/services/UploadService";

const CLIENT_SOURCE_PREFIX = "client:";

const messageColumns = {
  id: messageTable.id,
  author: messageTable.author,
  level: messageTable.level,
  text: messageTable.text,
  sourceId: messageTable.sourceId,
  createdAt: messageTable.createdAt,
};

const attachmentColumns = {
  id: attachmentTable.id,
  messageId: attachmentTable.messageId,
  name: attachmentTable.name,
  size: attachmentTable.size,
  mediaType: attachmentTable.mediaType,
};

type MessageRow = Pick<
  typeof messageTable.$inferSelect,
  keyof typeof messageColumns
>;

export type StoredAttachment = AttachmentDto & { messageId: string };

export class MessageService {
  constructor(private deps: Cradle) {}

  public append(
    input: {
      author: MessageAuthor;
      level: MessageLevel;
      text: string;
      files?: readonly StagedFile[];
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
    const inserted = this.deps.database.transaction((tx) => {
      const row = tx
        .insert(messageTable)
        .values({
          id: v7(),
          author: input.author,
          level: input.level,
          text: input.text,
          sourceId: sourceId ?? null,
        })
        .onConflictDoNothing({ target: messageTable.sourceId })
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
            })),
          )
          .run();
      }
      return row;
    });
    if (inserted !== undefined) {
      const message = this.#toDto(inserted);
      this.deps.chatEvents.publish("chat", { type: "messageAdded" });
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

  public list(query: MessageQuery): MessagePageDto {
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

  public search(query: {
    text: string;
    after?: Date | undefined;
    before?: Date | undefined;
    limit: number;
  }): MessageDto[] {
    const { database } = this.deps;
    const ids = searchIds(database, messageSearchIndex, {
      filter: sql.join(
        [
          sql`1`,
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
    return rows.map(({ sourceId, ...row }) => ({
      ...row,
      clientKey: sourceId?.startsWith(CLIENT_SOURCE_PREFIX)
        ? sourceId.slice(CLIENT_SOURCE_PREFIX.length)
        : null,
      files: files.get(row.id) ?? [],
    }));
  }

  #toDto(row: MessageRow): MessageDto {
    const [message] = this.#withFiles([row]);
    if (message === undefined) {
      throw new Error(`No message with id ${row.id}`);
    }
    return message;
  }
}
