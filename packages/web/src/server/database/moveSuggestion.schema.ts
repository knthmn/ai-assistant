import { integer, snakeCase, text } from "drizzle-orm/sqlite-core";

export const moveSuggestionTable = snakeCase.table("move_suggestion", {
  id: text().primaryKey(),
  thread: text().notNull().unique(),
  messageIds: text({ mode: "json" }).$type<string[]>().notNull(),
  target: text(),
  newTitle: text().notNull(),
  createdAt: integer({ mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});
