import { sql } from "drizzle-orm";
import {
  blob,
  check,
  index,
  integer,
  snakeCase,
  text,
} from "drizzle-orm/sqlite-core";

import {
  webhookRequestStates,
  webhookSecretSources,
} from "../../definitions/webhook.defn";

const sourceList = sql.raw(
  webhookSecretSources.map((source) => `'${source}'`).join(", "),
);
const stateList = sql.raw(
  webhookRequestStates.map((state) => `'${state}'`).join(", "),
);

export const webhookTable = snakeCase.table(
  "webhook",
  {
    id: text().primaryKey(),
    name: text().notNull().unique(),
    purpose: text().notNull(),
    token: text().notNull().unique(),
    handler: text().notNull(),
    secretSource: text({ enum: webhookSecretSources }).notNull(),
    encryptedSecret: text(),
    secretSetAt: integer({ mode: "timestamp_ms" }),
    maxBodyBytes: integer().notNull(),
    maxRequestsPerHour: integer().notNull(),
    requestCount: integer().notNull(),
    lastRequestAt: integer({ mode: "timestamp_ms" }),
    createdAt: integer({ mode: "timestamp_ms" })
      .notNull()
      .$defaultFn(() => new Date()),
    updatedAt: integer({ mode: "timestamp_ms" }).notNull(),
  },
  (table) => [
    check(
      "webhook_secret_source",
      sql`${table.secretSource} in (${sourceList})`,
    ),
  ],
);

export const webhookRequestTable = snakeCase.table(
  "webhook_request",
  {
    id: text().primaryKey(),
    webhookId: text()
      .notNull()
      .references(() => webhookTable.id, { onDelete: "cascade" }),
    receivedAt: integer({ mode: "timestamp_ms" }).notNull(),
    method: text().notNull(),
    query: text().notNull(),
    headers: text({ mode: "json" }).$type<[string, string][]>().notNull(),
    body: blob({ mode: "buffer" }).notNull(),
    bodySize: integer().notNull(),
    state: text({ enum: webhookRequestStates }).notNull(),
    note: text(),
    handlerError: text(),
  },
  (table) => [
    check("webhook_request_state", sql`${table.state} in (${stateList})`),
    index("webhook_request_webhook_id_received_at").on(
      table.webhookId,
      table.receivedAt,
    ),
    index("webhook_request_state_id").on(table.state, table.id),
  ],
);
