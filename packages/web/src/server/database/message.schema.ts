import { sql } from "drizzle-orm";
import { check, integer, snakeCase, text } from "drizzle-orm/sqlite-core";

import { messageAuthors, messageLevels } from "../../definitions/message.defn";

export const messageTable = snakeCase.table(
  "message",
  {
    id: text().primaryKey(),
    author: text({ enum: messageAuthors }).notNull(),
    level: text({ enum: messageLevels }).notNull().default("normal"),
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
    check(
      "message_level",
      sql`${table.level} in (${sql.raw(messageLevels.map((level) => `'${level}'`).join(", "))})`,
    ),
  ],
);
