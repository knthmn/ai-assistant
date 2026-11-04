import { index, integer, snakeCase, text } from "drizzle-orm/sqlite-core";

import { messageTable } from "./message.schema";

export const attachmentTable = snakeCase.table(
  "attachment",
  {
    id: text().primaryKey(),
    messageId: text()
      .notNull()
      .references(() => messageTable.id, { onDelete: "cascade" }),
    position: integer().notNull(),
    name: text().notNull(),
    mediaType: text().notNull(),
    size: integer().notNull(),
    width: integer(),
    height: integer(),
    createdAt: integer({ mode: "timestamp_ms" })
      .notNull()
      .$defaultFn(() => new Date()),
  },
  (table) => [
    index("attachment_message_id_position").on(table.messageId, table.position),
  ],
);
