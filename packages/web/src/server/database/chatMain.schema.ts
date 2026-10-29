import { snakeCase, text } from "drizzle-orm/sqlite-core";

export const chatMainTable = snakeCase.table("chat_main", {
  id: text().primaryKey(),
  readUpToId: text(),
});
