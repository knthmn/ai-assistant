import { asc, desc, eq, gt, lt } from "drizzle-orm";
import { v7 } from "uuid";

import type {
  MessageAuthor,
  MessageDto,
  MessagePageDto,
  MessageQuery,
} from "@/definitions/message.defn";
import type { Cradle } from "@/server/cradle";
import { messageTable } from "@/server/database/message.schema";

const CLIENT_SOURCE_PREFIX = "client:";

const messageColumns = {
  id: messageTable.id,
  author: messageTable.author,
  text: messageTable.text,
  sourceId: messageTable.sourceId,
  createdAt: messageTable.createdAt,
};

type MessageRow = Pick<
  typeof messageTable.$inferSelect,
  keyof typeof messageColumns
>;

function toDto({ sourceId, ...row }: MessageRow): MessageDto {
  return {
    ...row,
    clientKey: sourceId?.startsWith(CLIENT_SOURCE_PREFIX)
      ? sourceId.slice(CLIENT_SOURCE_PREFIX.length)
      : null,
  };
}

export class MessageService {
  constructor(private deps: Cradle) {}

  public append(
    input: { author: MessageAuthor; text: string } & (
      | { sourceId?: string; clientKey?: never }
      | { clientKey: string; sourceId?: never }
    ),
  ): MessageDto {
    const sourceId =
      input.clientKey === undefined
        ? input.sourceId
        : `${CLIENT_SOURCE_PREFIX}${input.clientKey}`;
    const inserted = this.deps.database
      .insert(messageTable)
      .values({
        id: v7(),
        author: input.author,
        text: input.text,
        sourceId: sourceId ?? null,
      })
      .onConflictDoNothing({ target: messageTable.sourceId })
      .returning(messageColumns)
      .get();
    if (inserted !== undefined) {
      this.deps.chatEvents.publish("chat", { type: "messageAdded" });
      return toDto(inserted);
    }
    if (sourceId === undefined) {
      throw new Error("Message insert returned no row");
    }

    const existing = this.deps.database
      .select(messageColumns)
      .from(messageTable)
      .where(eq(messageTable.sourceId, sourceId))
      .get();
    if (existing === undefined) {
      throw new Error(`No message with source ${sourceId}`);
    }
    return toDto(existing);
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
      messages: rows.slice(0, query.limit).map(toDto),
      hasMore: rows.length > query.limit,
    };
  }

  public listAfter(after: string | undefined, limit: number): MessageDto[] {
    return this.deps.database
      .select(messageColumns)
      .from(messageTable)
      .where(after === undefined ? undefined : gt(messageTable.id, after))
      .orderBy(asc(messageTable.id))
      .limit(limit)
      .all()
      .map(toDto);
  }
}
