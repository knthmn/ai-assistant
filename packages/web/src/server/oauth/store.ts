import { eq, isNull } from "drizzle-orm";
import { err, ok, type Result } from "neverthrow";

import {
  OAUTH_KEY_PATTERN,
  type OAuthAccountDto,
  type OAuthConfiguration,
  type OAuthError,
  oauthErrorValue,
  type OAuthIntegrationDto,
} from "@/definitions/oauth.defn";
import type { Drizzle } from "@/server/database/database";
import {
  oauthAccountTable,
  oauthIntegrationTable,
} from "@/server/database/oauth.schema";
import { OAuthProtocolError } from "@/server/oauth/oauthHttp";
import type { SecretCipher } from "@/server/secrets/encryption";

export type OAuthIntegrationRow = typeof oauthIntegrationTable.$inferSelect;
export type OAuthAccountRow = typeof oauthAccountTable.$inferSelect;

export function oauthError<T = never>(
  type: OAuthError["type"],
  message: string,
): Result<T, OAuthError> {
  return err(oauthErrorValue(type, message));
}

export async function protocolResult<T>(
  work: () => Promise<T>,
): Promise<Result<T, OAuthError>> {
  try {
    return ok(await work());
  } catch (error) {
    if (error instanceof OAuthProtocolError) {
      if (error.code === "secret_expired")
        return oauthError("OAUTH_SECRET_EXPIRED", error.message);
      if (error.code === "admin_required")
        return oauthError("OAUTH_ADMIN_REQUIRED", error.message);
      const type =
        error.code === "invalid_configuration" ||
        error.code === "blocked_destination"
          ? "OAUTH_INVALID"
          : error.code === "reconnect_required"
            ? "OAUTH_RECONNECT"
            : error.code === "client_rejected"
              ? "OAUTH_NOT_READY"
              : "OAUTH_UPSTREAM";
      return oauthError(type, error.message);
    }
    return oauthError(
      "OAUTH_UPSTREAM",
      "The OAuth service could not complete this operation. Try again from Settings.",
    );
  }
}

export function clientIdentity(id: string): string {
  return `oauth-integration\0${id}\0client-secret`;
}

export function tokenIdentity(id: string, kind: "access" | "refresh"): string {
  return `oauth-account\0${id}\0${kind}`;
}

export function flowIdentity(hash: string): string {
  return `oauth-flow\0${hash}`;
}

export function accountRef(
  integration: OAuthIntegrationRow,
  account: OAuthAccountRow,
): string {
  return `oauth:${integration.key}/${String(account.number)}`;
}

export function apiScopes(
  scopes: readonly string[],
  config: OAuthConfiguration,
): string[] {
  const normalize = (scope: string) => {
    const policy = config.scopeNormalization;
    let result =
      policy.removePrefix !== null && scope.startsWith(policy.removePrefix)
        ? scope.slice(policy.removePrefix.length)
        : scope;
    result = Object.hasOwn(policy.aliases, result)
      ? (policy.aliases[result] ?? result)
      : result;
    return policy.caseSensitive ? result : result.toLowerCase();
  };
  const protocol = new Set(config.protocolScopes.map(normalize));
  return [
    ...new Set(scopes.map(normalize).filter((scope) => !protocol.has(scope))),
  ].sort();
}

export function accountDto(
  row: OAuthAccountRow,
  integration: OAuthIntegrationRow,
): OAuthAccountDto {
  const config = integration.activeConfiguration;
  const granted =
    config === null ? row.grantedScopes : apiScopes(row.grantedScopes, config);
  const required =
    config === null
      ? integration.scopes
      : apiScopes(integration.scopes, config);
  return {
    id: row.id,
    revision: row.revision,
    ref: accountRef(integration, row),
    name: row.name,
    needsName: row.needsName,
    identityVerified: row.identityKey !== null,
    grantedScopes: row.grantedScopes,
    missingScopes: required.filter((scope) => !granted.includes(scope)),
    status: row.status,
    lastError: row.lastError,
    lastErrorAt: row.lastErrorAt,
    expiresAt: row.expiresAt,
  };
}

export function integrationDto(
  row: OAuthIntegrationRow,
  accounts: readonly OAuthAccountRow[],
): OAuthIntegrationDto {
  return {
    id: row.id,
    key: row.key,
    description: row.description,
    scopes: row.scopes,
    activeConfiguration: row.activeConfiguration,
    pendingConfiguration: row.pendingConfiguration,
    clientId: row.clientId,
    clientSecretSet: row.encryptedClientSecret !== null,
    revision: row.revision,
    accounts: accounts.map((account) => accountDto(account, row)),
  };
}

export function findIntegration(
  database: Drizzle,
  id: string,
): OAuthIntegrationRow | undefined {
  const row = database
    .select()
    .from(oauthIntegrationTable)
    .where(eq(oauthIntegrationTable.id, id))
    .get();
  return row?.deletedAt === null ? row : undefined;
}

export function integrationRows(database: Drizzle): OAuthIntegrationRow[] {
  return database
    .select()
    .from(oauthIntegrationTable)
    .where(isNull(oauthIntegrationTable.deletedAt))
    .all();
}

export function clientCredentials(
  integration: OAuthIntegrationRow,
  cipher: SecretCipher,
) {
  return {
    clientId: integration.clientId ?? "",
    clientSecret:
      integration.encryptedClientSecret === null
        ? null
        : cipher.decrypt(
            integration.encryptedClientSecret,
            clientIdentity(integration.id),
          ),
  };
}

const ACCOUNT_REF = new RegExp(
  `^oauth:(${OAUTH_KEY_PATTERN.source.slice(1, -1)})/([1-9][0-9]{0,8})$`,
);

export function parseAccountRef(
  ref: string,
): { key: string; number: number } | undefined {
  const match = ACCOUNT_REF.exec(ref);
  if (match?.[1] === undefined || match[2] === undefined) return undefined;
  return { key: match[1], number: Number(match[2]) };
}

export function readyConfiguration(
  row: OAuthIntegrationRow,
): Result<OAuthConfiguration, OAuthError> {
  const config = row.activeConfiguration;
  if (
    config === null ||
    row.clientId === null ||
    (config.clientAuth !== "none" && row.encryptedClientSecret === null)
  ) {
    return oauthError(
      "OAUTH_NOT_READY",
      "Approve the integration and enter its client credentials in Settings.",
    );
  }
  return ok(config);
}
