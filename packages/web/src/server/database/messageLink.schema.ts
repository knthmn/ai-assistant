import { index, integer, snakeCase, text } from "drizzle-orm/sqlite-core";

import { linkPreviewTable } from "./linkPreview.schema";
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
    previewId: text().references(() => linkPreviewTable.id, {
      onDelete: "set null",
    }),
  },
  (table) => [
    index("message_link_message_id_position").on(
      table.messageId,
      table.position,
    ),
    index("message_link_preview_id").on(table.previewId),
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
