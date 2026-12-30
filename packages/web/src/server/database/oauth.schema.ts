import { sql } from "drizzle-orm";
import {
  check,
  integer,
  snakeCase,
  text,
  uniqueIndex,
} from "drizzle-orm/sqlite-core";

import type {
  ConnectionAccess,
  ConnectionProvider,
  Permission,
} from "../../definitions/connection.defn.ts";
import {
  type OAuthConfiguration,
  oauthLastErrors,
} from "../../definitions/oauth.defn.ts";

export const oauthIntegrationTable = snakeCase.table("oauth_integration", {
  id: text().primaryKey(),
  connection: text({ mode: "json" }).$type<{
    provider: ConnectionProvider;
    access: ConnectionAccess;
    requested: ConnectionAccess;
    declined?: Permission[];
    secretExpires?: string | undefined;
  }>(),
  key: text().notNull().unique(),
  description: text().notNull(),
  scopes: text({ mode: "json" }).$type<string[]>().notNull(),
  activeConfiguration: text({ mode: "json" }).$type<OAuthConfiguration>(),
  pendingConfiguration: text({ mode: "json" }).$type<OAuthConfiguration>(),
  clientId: text(),
  encryptedClientSecret: text(),
  revision: integer().notNull(),
  configurationVersion: integer().notNull(),
  nextAccountNumber: integer().notNull(),
  deletedAt: integer({ mode: "timestamp_ms" }),
  createdAt: integer({ mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
  updatedAt: integer({ mode: "timestamp_ms" }).notNull(),
});

export const oauthAccountTable = snakeCase.table(
  "oauth_account",
  {
    id: text().primaryKey(),
    integrationId: text()
      .notNull()
      .references(() => oauthIntegrationTable.id),
    number: integer().notNull(),
    placeholder: text().notNull().unique(),
    identityKey: text(),
    name: text().notNull(),
    needsName: integer({ mode: "boolean" }).notNull(),
    grantedScopes: text({ mode: "json" }).$type<string[]>().notNull(),
    encryptedAccessToken: text(),
    encryptedRefreshToken: text(),
    expiresAt: integer({ mode: "timestamp_ms" }),
    issuedAt: integer({ mode: "timestamp_ms" }).notNull(),
    status: text({ enum: ["connected", "reconnect"] }).notNull(),
    lastError: text({ enum: oauthLastErrors }),
    lastErrorAt: integer({ mode: "timestamp_ms" }),
    retryAt: integer({ mode: "timestamp_ms" }),
    revision: integer().notNull(),
    tokenGeneration: integer().notNull(),
    createdAt: integer({ mode: "timestamp_ms" })
      .notNull()
      .$defaultFn(() => new Date()),
    updatedAt: integer({ mode: "timestamp_ms" }).notNull(),
  },
  (table) => [
    uniqueIndex("oauth_account_number").on(table.integrationId, table.number),
    uniqueIndex("oauth_account_identity").on(
      table.integrationId,
      table.identityKey,
    ),
    check(
      "oauth_account_usable",
      sql`${table.status} != 'connected' or ${table.encryptedAccessToken} is not null`,
    ),
  ],
);

export const oauthFlowTable = snakeCase.table("oauth_flow", {
  stateHash: text().primaryKey(),
  sessionHash: text().notNull(),
  integrationId: text()
    .notNull()
    .references(() => oauthIntegrationTable.id),
  accountId: text().references(() => oauthAccountTable.id),
  configurationVersion: integer().notNull(),
  scopes: text({ mode: "json" }).$type<string[]>().notNull(),
  redirectUri: text().notNull(),
  encryptedVerifier: text(),
  nonce: text(),
  expiresAt: integer({ mode: "timestamp_ms" }).notNull(),
  createdAt: integer({ mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});
