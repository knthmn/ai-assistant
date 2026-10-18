import { desc, eq, lt } from "drizzle-orm";
import { v7 } from "uuid";

import type {
  MessageAuthor,
  MessageDto,
  MessagePageDto,
  MessageQuery,
} from "@/definitions/message.defn";
import type { Cradle } from "@/server/cradle";
import { messageTable } from "@/server/database/message.schema";

const messageColumns = {
  id: messageTable.id,
  author: messageTable.author,
  text: messageTable.text,
  createdAt: messageTable.createdAt,
};

export class MessageService {
  constructor(private deps: Cradle) {}

  public append(input: {
    author: MessageAuthor;
    text: string;
    sourceId?: string;
  }): MessageDto {
    const inserted = this.deps.database
      .insert(messageTable)
      .values({
        id: v7(),
        author: input.author,
        text: input.text,
        sourceId: input.sourceId ?? null,
      })
      .onConflictDoNothing({ target: messageTable.sourceId })
      .returning(messageColumns)
      .get();
    if (inserted !== undefined) {
      return inserted;
    }
    if (input.sourceId === undefined) {
      throw new Error("Message insert returned no row");
    }

    const existing = this.deps.database
      .select(messageColumns)
      .from(messageTable)
      .where(eq(messageTable.sourceId, input.sourceId))
      .get();
    if (existing === undefined) {
      throw new Error(`No message with source ${input.sourceId}`);
    }
    return existing;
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
      messages: rows.slice(0, query.limit),
      hasMore: rows.length > query.limit,
    };
  }
}
