import { sql } from "drizzle-orm";
import { check, integer, snakeCase, text } from "drizzle-orm/sqlite-core";

import {
  secretModes,
  type SecretProposal,
} from "../../definitions/secret.defn";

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
    pending: text({ mode: "json" }).$type<SecretProposal>(),
    encryptedProposal: text(),
    revision: integer().notNull(),
    createdAt: integer({ mode: "timestamp_ms" })
      .notNull()
      .$defaultFn(() => new Date()),
    updatedAt: integer({ mode: "timestamp_ms" }).notNull(),
  },
  (table) => [check("secret_mode", sql`${table.mode} in (${modeList})`)],
);

export const retiredSecretKeyTable = snakeCase.table("retired_secret_key", {
  key: text().primaryKey(),
});
