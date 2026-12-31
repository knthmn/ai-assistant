import { sql } from "drizzle-orm";
import { check, integer, snakeCase, text } from "drizzle-orm/sqlite-core";

import { activityLevels } from "../../definitions/activity.defn";
import { chatThreadTable } from "./chatThread.schema";

export const activityTable = snakeCase.table(
  "activity",
  {
    id: text().primaryKey(),
    level: text({ enum: activityLevels }).notNull(),
    text: text().notNull(),
    threadId: text().references(() => chatThreadTable.id),
    threadRecorded: integer({ mode: "boolean" }).notNull().default(false),
    sourceId: text().unique(),
    createdAt: integer({ mode: "timestamp_ms" })
      .notNull()
      .$defaultFn(() => new Date()),
  },
  (table) => [
    check(
      "activity_level",
      sql`${table.level} in (${sql.raw(activityLevels.map((level) => `'${level}'`).join(", "))})`,
    ),
  ],
);
