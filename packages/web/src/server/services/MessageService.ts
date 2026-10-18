import { desc, lt } from "drizzle-orm";
import { v7 } from "uuid";

import type {
  MessageAuthor,
  MessageDto,
  MessagePageDto,
  MessageQuery,
} from "@/definitions/message.defn";
import type { Cradle } from "@/server/cradle";
import { messageTable } from "@/server/database/message.schema";

export class MessageService {
  constructor(private deps: Cradle) {}

  public append(input: { author: MessageAuthor; text: string }): MessageDto {
    return this.deps.database
      .insert(messageTable)
      .values({ id: v7(), author: input.author, text: input.text })
      .returning()
      .get();
  }

  public list(query: MessageQuery): MessagePageDto {
    const rows = this.deps.database
      .select()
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
