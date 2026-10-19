import { blob, index, integer, snakeCase, text } from "drizzle-orm/sqlite-core";

export const passkeyTable = snakeCase.table("passkey", {
  id: text().primaryKey(),
  userHandle: text().notNull(),
  publicKey: blob({ mode: "buffer" }).notNull(),
  counter: integer().notNull(),
  transports: text({ mode: "json" }).$type<string[]>().notNull(),
  createdAt: integer({ mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
  lastUsedAt: integer({ mode: "timestamp_ms" }),
});

export const sessionTable = snakeCase.table(
  "session",
  {
    id: text().primaryKey(),
    createdAt: integer({ mode: "timestamp_ms" })
      .notNull()
      .$defaultFn(() => new Date()),
    expiresAt: integer({ mode: "timestamp_ms" }).notNull(),
  },
  (table) => [index("session_expires_at").on(table.expiresAt)],
);

export const setupTokenTable = snakeCase.table("setup_token", {
  id: text().primaryKey(),
  expiresAt: integer({ mode: "timestamp_ms" }).notNull(),
});
