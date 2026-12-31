import {
  index,
  integer,
  primaryKey,
  snakeCase,
  text,
  uniqueIndex,
} from "drizzle-orm/sqlite-core";

import {
  type MailFilters,
  pushProblems,
  watchEvents,
} from "../../definitions/watch.defn.ts";
import { oauthIntegrationTable } from "./oauth.schema";

export type MailSummary = {
  messageId: string;
  folder?: string;
  spam?: boolean;
  from: string;
  to: string;
  cc: string;
  subject: string;
  receivedAt: number;
  preview: string;
};
export type WatchEventData =
  | { type: "mail"; mail: MailSummary; name: string; instruction: string }
  | { type: "gap"; from: number; to: number };

export const watchTable = snakeCase.table(
  "watch",
  {
    id: text().primaryKey(),
    integrationId: text()
      .notNull()
      .references(() => oauthIntegrationTable.id),
    startPosition: text().notNull(),
    event: text({ enum: watchEvents }).notNull(),
    name: text().notNull(),
    filters: text({ mode: "json" }).$type<MailFilters>().notNull(),
    instruction: text().notNull(),
    checkFailures: integer().notNull().default(0),
    folderMissing: integer({ mode: "boolean" }).notNull(),
    lastMatchAt: integer({ mode: "timestamp_ms" }),
    createdAt: integer({ mode: "timestamp_ms" }).notNull(),
    updatedAt: integer({ mode: "timestamp_ms" }).notNull(),
  },
  (table) => [index("watch_integration_id").on(table.integrationId)],
);

export type ReadPause = { from: number; to: number | null };

export const watchSourceTable = snakeCase.table("watch_source", {
  integrationId: text()
    .primaryKey()
    .references(() => oauthIntegrationTable.id),
  revision: integer().notNull(),
  position: text(),
  pauses: text({ mode: "json" }).$type<ReadPause[]>().notNull().default([]),
  since: integer({ mode: "timestamp_ms" }),
  checkedAt: integer({ mode: "timestamp_ms" }),
  topic: text(),
  serviceAccount: text(),
  registeredAt: integer({ mode: "timestamp_ms" }),
  pushProblem: text({ enum: [...pushProblems, "outlook"] }),
});

export const watchAppearanceTable = snakeCase.table(
  "watch_appearance",
  {
    watchId: text()
      .notNull()
      .references(() => watchTable.id, { onDelete: "cascade" }),
    fingerprint: text().notNull(),
    pending: integer({ mode: "boolean" }).notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.watchId, table.fingerprint] }),
    index("watch_appearance_pending").on(table.watchId, table.pending),
  ],
);

export const watchEventTable = snakeCase.table(
  "watch_event",
  {
    id: text().primaryKey(),
    integrationId: text()
      .notNull()
      .references(() => oauthIntegrationTable.id),
    watchId: text().references(() => watchTable.id, { onDelete: "cascade" }),
    key: text().notNull(),
    data: text({ mode: "json" }).$type<WatchEventData>(),
    deliveredAt: integer({ mode: "timestamp_ms" }),
    createdAt: integer({ mode: "timestamp_ms" }).notNull(),
  },
  (table) => [
    uniqueIndex("watch_event_key").on(table.watchId, table.key),
    index("watch_event_delivered_at").on(table.deliveredAt, table.id),
  ],
);

export const outlookSubscriptionTable = snakeCase.table(
  "outlook_subscription",
  {
    id: text().primaryKey(),
    integrationId: text()
      .notNull()
      .references(() => watchSourceTable.integrationId, {
        onDelete: "cascade",
      }),
    folder: text().notNull(),
    stateDigest: text().notNull(),
    renewAt: integer({ mode: "timestamp_ms" }).notNull(),
    expiresAt: integer({ mode: "timestamp_ms" }).notNull(),
    replace: integer({ mode: "boolean" }).notNull(),
    endpoint: text().notNull(),
  },
  (table) => [
    uniqueIndex("outlook_subscription_folder").on(
      table.integrationId,
      table.folder,
    ),
  ],
);
