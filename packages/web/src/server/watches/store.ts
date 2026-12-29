import { and, eq, sql } from "drizzle-orm";

import {
  type WatchDto,
  type watchProblems,
  watchableProviders,
} from "@/definitions/watch.defn";
import { ClientError } from "@/server/connections/clients/contracts";
import { providers } from "@/server/connections/providers";
import type { Drizzle } from "@/server/database/database";
import {
  oauthAccountTable,
  oauthIntegrationTable,
} from "@/server/database/oauth.schema";
import {
  notionSubscriptionTable,
  watchEventTable,
  watchSourceTable,
  watchTable,
} from "@/server/database/watch.schema";
import type {
  OAuthAccountRow,
  OAuthIntegrationRow,
} from "@/server/oauth/store";

export type WatchRow = typeof watchTable.$inferSelect;
export type WatchSourceRow = typeof watchSourceTable.$inferSelect;
export type WatchConnection = {
  id: string;
  ref: string;
  provider: NonNullable<OAuthIntegrationRow["connection"]>["provider"];
  account: string;
  name?: string;
  problem: Exclude<(typeof watchProblems)[number], "folder" | "check"> | null;
};

function connectionProblem(
  row: NonNullable<OAuthIntegrationRow["connection"]>,
  account: OAuthAccountRow,
): WatchConnection["problem"] {
  if (account.lastError === "secret_expired") return "expired";
  if (account.lastError === "admin_required") return "approval";
  if (account.lastError === "client_rejected") return "client";
  if (!row.access.read) return "read";
  if (
    account.status !== "connected" ||
    account.encryptedAccessToken === null ||
    !providers[row.provider].granted(
      account.grantedScopes,
      row.provider === "notion" ? "notion" : "mail",
      "read",
    )
  )
    return "signin";
  return null;
}

export function watchConnections(
  database: Drizzle,
  id?: string,
): Map<string, WatchConnection> {
  const rows = database
    .select({
      row: oauthIntegrationTable,
      account: oauthAccountTable,
      enabledAt: notionSubscriptionTable.enabledAt,
    })
    .from(oauthIntegrationTable)
    .innerJoin(
      oauthAccountTable,
      eq(oauthAccountTable.integrationId, oauthIntegrationTable.id),
    )
    .leftJoin(
      notionSubscriptionTable,
      eq(notionSubscriptionTable.integrationId, oauthIntegrationTable.id),
    )
    .where(id === undefined ? undefined : eq(oauthIntegrationTable.id, id))
    .all();
  return new Map(
    rows.flatMap(({ row, account, enabledAt }) =>
      row.connection === null ||
      !watchableProviders.includes(row.connection.provider) ||
      row.deletedAt !== null
        ? []
        : [
            [
              row.id,
              {
                id: row.id,
                ref: row.key.slice("connection:".length),
                provider: row.connection.provider,
                account: account.name,
                ...(row.connection.provider === "notion"
                  ? { name: row.description }
                  : {}),
                problem:
                  connectionProblem(row.connection, account) ??
                  (row.connection.provider === "notion" && !enabledAt
                    ? "setup"
                    : null),
              },
            ] as const,
          ],
    ),
  );
}

export function upgradeWatchFolders(database: Drizzle) {
  const { filters, folderMissing } = watchTable;
  database
    .update(watchTable)
    .set({
      filters: sql`json_set(json_remove(${filters}, '$.folder'), '$.folders',
      json_array(json(case when ${folderMissing} then
        json_set(${filters}, '$.folder.missing', json('true')) -> '$.folder'
        else ${filters} -> '$.folder' end)))`,
    })
    .where(
      and(
        eq(watchTable.event, "mail.new"),
        sql`json_type(${filters}, '$.folder') = 'object'`,
      ),
    )
    .run();
}

export function watchDto(
  row: WatchRow,
  { problem, ...connection }: WatchConnection,
): WatchDto {
  return {
    id: row.id,
    name: row.name,
    event: row.event,
    connection,
    filters:
      "page" in row.filters
        ? row.filters
        : {
            ...row.filters,
            folders: row.filters.folders.map(({ name, kind, missing }) => ({
              name,
              kind,
              missing,
            })),
          },
    instruction: row.instruction,
    problem:
      problem ??
      ("page" in row.filters
        ? row.notionProblem
        : row.checkFailures >= 2 && !row.folderMissing
          ? "check"
          : row.filters.folders.some((folder) => folder.missing)
            ? "folder"
            : null),
    lastMatchAt: row.lastMatchAt,
    createdAt: row.createdAt,
  };
}

export function watchSource(
  database: Drizzle,
  integrationId: string,
): WatchSourceRow | undefined {
  return database
    .select()
    .from(watchSourceTable)
    .where(eq(watchSourceTable.integrationId, integrationId))
    .get();
}

export function watchesOf(
  database: Drizzle,
  integrationId: string,
): WatchRow[] {
  return database
    .select()
    .from(watchTable)
    .where(eq(watchTable.integrationId, integrationId))
    .all();
}

const NO_POSITION = {
  position: null,
  since: null,
  checkedAt: null,
  pauses: [],
};

export function touchSource(database: Drizzle, integrationId: string): void {
  database
    .insert(watchSourceTable)
    .values({ integrationId, revision: 1 })
    .onConflictDoUpdate({
      target: watchSourceTable.integrationId,
      set: { revision: sql`${watchSourceTable.revision} + 1` },
    })
    .run();
}

export function changeRead(
  database: Drizzle,
  integrationId: string,
  enabled: boolean,
): void {
  const source = watchSource(database, integrationId);
  if (!source?.position) return;
  const { pauses } = source;
  const last = pauses.at(-1);
  if (!enabled) pauses.push({ from: Date.now(), to: null });
  else if (last?.to === null) last.to = Date.now();
  database
    .update(watchSourceTable)
    .set({
      revision: sql`${watchSourceTable.revision} + 1`,
      pauses,
    })
    .where(eq(watchSourceTable.integrationId, integrationId))
    .run();
}

function forgetPosition(database: Drizzle, integrationId: string): void {
  database
    .update(watchSourceTable)
    .set({ ...NO_POSITION, revision: sql`${watchSourceTable.revision} + 1` })
    .where(eq(watchSourceTable.integrationId, integrationId))
    .run();
}

export function forgetWithoutWatches(
  database: Drizzle,
  integrationId: string,
): boolean {
  touchSource(database, integrationId);
  if (watchesOf(database, integrationId).length > 0) return false;
  forgetPosition(database, integrationId);
  database
    .delete(watchEventTable)
    .where(eq(watchEventTable.integrationId, integrationId))
    .run();
  return true;
}

export function updateSource(
  database: Drizzle,
  integrationId: string,
  values: Partial<Omit<WatchSourceRow, "integrationId" | "revision">>,
): void {
  database
    .update(watchSourceTable)
    .set(values)
    .where(eq(watchSourceTable.integrationId, integrationId))
    .run();
}

export function deleteSource(
  database: Drizzle,
  integrationId: string,
): string[] {
  database
    .delete(watchEventTable)
    .where(eq(watchEventTable.integrationId, integrationId))
    .run();
  const watches = database
    .delete(watchTable)
    .where(eq(watchTable.integrationId, integrationId))
    .returning({ name: watchTable.name })
    .all();
  database
    .delete(watchSourceTable)
    .where(eq(watchSourceTable.integrationId, integrationId))
    .run();
  database
    .delete(notionSubscriptionTable)
    .where(eq(notionSubscriptionTable.integrationId, integrationId))
    .run();
  return watches.map((watch) => watch.name);
}

export function atPosition(source: WatchSourceRow) {
  return and(
    eq(watchSourceTable.integrationId, source.integrationId),
    eq(watchSourceTable.revision, source.revision),
    source.position === null
      ? sql`${watchSourceTable.position} is null`
      : eq(watchSourceTable.position, source.position),
  );
}

export function isRejected(error: unknown): boolean {
  return (
    error instanceof ClientError &&
    error.status !== undefined &&
    [400, 403, 404].includes(error.status)
  );
}

export function escapeMarkdown(text: string): string {
  return text.replaceAll(/[\\`*_[\]<>#|~!&]/gu, String.raw`\$&`);
}

export function bold(text: string): string {
  return `**${escapeMarkdown(text)}**`;
}
