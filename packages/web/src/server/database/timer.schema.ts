import { sql } from "drizzle-orm";
import {
  check,
  index,
  integer,
  snakeCase,
  text,
} from "drizzle-orm/sqlite-core";

import { timerKinds } from "../../definitions/timer.defn";

export const timerTable = snakeCase.table(
  "timer",
  {
    id: text().primaryKey(),
    note: text().notNull(),
    kind: text({ enum: timerKinds }).notNull(),
    cron: text(),
    localAt: text(),
    nextRunAt: integer({ mode: "timestamp_ms" }).notNull(),
    revision: integer().notNull(),
    createdAt: integer({ mode: "timestamp_ms" })
      .notNull()
      .$defaultFn(() => new Date()),
    updatedAt: integer({ mode: "timestamp_ms" }).notNull(),
  },
  (table) => [
    check(
      "timer_kind",
      sql`${table.kind} in (${sql.raw(timerKinds.map((kind) => `'${kind}'`).join(", "))})`,
    ),
    index("timer_next_run_at").on(table.nextRunAt),
  ],
);
