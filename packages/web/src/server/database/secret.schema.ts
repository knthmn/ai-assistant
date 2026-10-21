import { sql } from "drizzle-orm";
import { check, integer, snakeCase, text } from "drizzle-orm/sqlite-core";

import { secretModes } from "../../definitions/secret.defn";

const modeList = sql.raw(secretModes.map((mode) => `'${mode}'`).join(", "));

export const secretTable = snakeCase.table(
  "secret",
  {
    id: text().primaryKey(),
    key: text().notNull().unique(),
    description: text().notNull().default(""),
    group: text().notNull().default(""),
    mode: text({ enum: secretModes }).notNull(),
    hosts: text({ mode: "json" }).$type<string[]>().notNull(),
    placeholder: text().notNull().unique(),
    encryptedValue: text(),
    valueSetAt: integer({ mode: "timestamp_ms" }),
    pendingMode: text({ enum: secretModes }),
    pendingHosts: text({ mode: "json" }).$type<string[]>(),
    revision: integer().notNull(),
    createdAt: integer({ mode: "timestamp_ms" })
      .notNull()
      .$defaultFn(() => new Date()),
    updatedAt: integer({ mode: "timestamp_ms" }).notNull(),
  },
  (table) => [
    check("secret_mode", sql`${table.mode} in (${modeList})`),
    check(
      "secret_pending_mode",
      sql`${table.pendingMode} is null or ${table.pendingMode} in (${modeList})`,
    ),
  ],
);
