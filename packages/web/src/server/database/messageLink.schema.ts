import { index, integer, snakeCase, text } from "drizzle-orm/sqlite-core";

import { messageTable } from "./message.schema";

export const messageLinkTable = snakeCase.table(
  "message_link",
  {
    id: text().primaryKey(),
    messageId: text()
      .notNull()
      .references(() => messageTable.id, { onDelete: "cascade" }),
    position: integer().notNull(),
    url: text().notNull(),
    title: text(),
    domain: text().notNull(),
  },
  (table) => [
    index("message_link_message_id_position").on(
      table.messageId,
      table.position,
    ),
  ],
);

export const messageLinkBackfillTable = snakeCase.table(
  "message_link_backfill",
  {
    id: integer().primaryKey(),
    cursor: text(),
    completedAt: integer({ mode: "timestamp_ms" }),
  },
);
