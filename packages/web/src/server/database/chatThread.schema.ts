import { integer, snakeCase, text } from "drizzle-orm/sqlite-core";

export const chatThreadTable = snakeCase.table("chat_thread", {
  id: text().primaryKey(),
  title: text().notNull(),
  sourceId: text().unique(),
  readUpToId: text(),
  archivedAt: integer({ mode: "timestamp_ms" }),
  createdAt: integer({ mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});
