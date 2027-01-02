import { sql } from "drizzle-orm";
import {
  type AnySQLiteColumn,
  check,
  index,
  integer,
  snakeCase,
  text,
} from "drizzle-orm/sqlite-core";

import { messageAuthors, messageLevels } from "../../definitions/message.defn";
import { chatThreadTable } from "./chatThread.schema";

export const messageTable = snakeCase.table(
  "message",
  {
    id: text().primaryKey(),
    author: text({ enum: messageAuthors }).notNull(),
    level: text({ enum: messageLevels }).notNull().default("normal"),
    text: text().notNull(),
    threadId: text().references(() => chatThreadTable.id),
    sourceId: text().unique(),
    replyToId: text().references((): AnySQLiteColumn => messageTable.id),
    readAt: integer({ mode: "timestamp_ms" }),
    editedAt: integer({ mode: "timestamp_ms" }),
    createdAt: integer({ mode: "timestamp_ms" })
      .notNull()
      .$defaultFn(() => new Date()),
  },
  (table) => [
    index("message_thread_id_id").on(table.threadId, table.id),
    index("message_edited_at").on(table.editedAt),
    index("message_reply_to_id").on(table.replyToId),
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

export const messageChangeTable = snakeCase.table("message_change", {
  revision: integer().primaryKey({ autoIncrement: true }),
  messageId: text()
    .notNull()
    .unique()
    .references(() => messageTable.id, { onDelete: "cascade" }),
});
