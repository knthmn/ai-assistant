import { sql } from "drizzle-orm";
import { check, integer, snakeCase, text } from "drizzle-orm/sqlite-core";

import { messageAuthors } from "../../definitions/message.defn";

export const messageTable = snakeCase.table(
  "message",
  {
    id: text().primaryKey(),
    author: text({ enum: messageAuthors }).notNull(),
    text: text().notNull(),
    sourceId: text().unique(),
    createdAt: integer({ mode: "timestamp_ms" })
      .notNull()
      .$defaultFn(() => new Date()),
  },
  (table) => [
    check(
      "message_author",
      sql`${table.author} in (${sql.raw(messageAuthors.map((author) => `'${author}'`).join(", "))})`,
    ),
  ],
);
