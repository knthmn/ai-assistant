import { sql } from "drizzle-orm";
import { check, integer, snakeCase, text } from "drizzle-orm/sqlite-core";

import { pushTransports } from "../../definitions/push.defn";
import { sessionTable } from "./auth.schema";

const transportList = sql.raw(
  pushTransports.map((transport) => `'${transport}'`).join(", "),
);

export const pushDeviceTable = snakeCase.table(
  "push_device",
  {
    id: text().primaryKey(),
    sessionId: text()
      .notNull()
      .unique()
      .references(() => sessionTable.id, { onDelete: "cascade" }),
    transport: text({ enum: pushTransports }).notNull(),
    endpoint: text().notNull().unique(),
    keys: text({ mode: "json" })
      .$type<{ p256dh: string; auth: string }>()
      .notNull(),
    browser: text(),
    system: text(),
    locale: text().notNull(),
    showContent: integer({ mode: "boolean" }).notNull().default(false),
    createdAt: integer({ mode: "timestamp_ms" })
      .notNull()
      .$defaultFn(() => new Date()),
    lastSentAt: integer({ mode: "timestamp_ms" }),
  },
  (table) => [
    check(
      "push_device_transport",
      sql`${table.transport} in (${transportList})`,
    ),
  ],
);
