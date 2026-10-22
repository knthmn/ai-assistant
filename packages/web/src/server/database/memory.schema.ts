import { integer, snakeCase, text } from "drizzle-orm/sqlite-core";

export const memoryTable = snakeCase.table("memory", {
  id: text().primaryKey(),
  content: text().notNull(),
  pinned: integer({ mode: "boolean" }).notNull(),
  createdAt: integer({ mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
  updatedAt: integer({ mode: "timestamp_ms" }).notNull(),
});
