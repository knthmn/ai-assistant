import { and, eq } from "drizzle-orm";
import { err, ok, type Result } from "neverthrow";

import {
  OAuthConfiguration,
  type OAuthError,
  type OAuthLastError,
  oauthReconnectError,
  oauthRevealDeniedError,
} from "@/definitions/oauth.defn";
import { oauthCredential, providers } from "@/server/connections/providers";
import type { Drizzle } from "@/server/database/database";
import {
  oauthAccountTable,
  oauthFlowTable,
  oauthIntegrationTable,
} from "@/server/database/oauth.schema";
import { OAuthProtocolError, type OAuthHttp } from "@/server/oauth/oauthHttp";
import {
  accountRef,
  clientCredentials,
  clientIdentity,
  findIntegration,
  flowIdentity,
  integrationRows,
  type OAuthAccountRow,
  oauthError,
  parseAccountRef,
  readyConfiguration,
  tokenIdentity,
} from "@/server/oauth/store";
import { refreshTokens } from "@/server/oauth/tokenExchange";
import type { SecretCipher } from "@/server/secrets/encryption";
import type {
  ActiveSecret,
  SecretRuntime,
} from "@/server/secrets/SecretRuntime";
import { restartNotionWatches } from "@/server/watches/notionStore";

type OAuthRuntimeDependencies = {
  database: Drizzle;
  secretCipher: SecretCipher;
  secretRuntime: SecretRuntime;
  oauthHttp: OAuthHttp;
};

export class OAuthRuntime {
  readonly #gates = new Map<string, Promise<void>>();
  readonly #flights = new Map<string, Promise<Result<void, OAuthError>>>();

  #deps: OAuthRuntimeDependencies;

  constructor(deps: OAuthRuntimeDependencies) {
    this.#deps = deps;
    this.configure(deps);
  }

  public configure(deps: OAuthRuntimeDependencies): void {
    this.#deps = deps;
    deps.secretRuntime.setOAuthResolver((ref, reveal) =>
      this.ensure(ref, reveal),
    );
  }

  public async run<T>(key: string, work: () => T | Promise<T>): Promise<T> {
    const previous = this.#gates.get(key) ?? Promise.resolve();
    let release = () => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const tail = previous.then(() => gate);
    this.#gates.set(key, tail);
    await previous;
    try {
      return await work();
    } finally {
      release();
      if (this.#gates.get(key) === tail) this.#gates.delete(key);
    }
  }

  public publish(): void {
    const { database, secretCipher, secretRuntime } = this.#deps;
    const integrations = integrationRows(database);
    const byId = new Map(
      integrations.map((integration) => [integration.id, integration]),
    );
    for (const integration of integrations) {
      if (integration.encryptedClientSecret !== null)
        secretCipher.decrypt(
          integration.encryptedClientSecret,
          clientIdentity(integration.id),
        );
      if (integration.activeConfiguration !== null)
        OAuthConfiguration.parse(integration.activeConfiguration);
      if (integration.pendingConfiguration !== null)
        OAuthConfiguration.parse(integration.pendingConfiguration);
    }
    for (const flow of database.select().from(oauthFlowTable).all()) {
      if (flow.encryptedVerifier !== null)
        secretCipher.decrypt(
          flow.encryptedVerifier,
          flowIdentity(flow.stateHash),
        );
    }
    const active: ActiveSecret[] = [];
    for (const account of database.select().from(oauthAccountTable).all()) {
      const integration = byId.get(account.integrationId);
      if (account.encryptedRefreshToken !== null)
        secretCipher.decrypt(
          account.encryptedRefreshToken,
          tokenIdentity(account.id, "refresh"),
        );
      const token =
        account.encryptedAccessToken === null
          ? undefined
          : secretCipher.decrypt(
              account.encryptedAccessToken,
              tokenIdentity(account.id, "access"),
            );
      if (integration === undefined) continue;
      const config = integration.activeConfiguration;
      if (integration.connection) {
        if (token !== undefined)
          secretRuntime.rememberForRedaction(token, integration.key);
        if (
          !integration.connection.access.commands ||
          account.lastError === "client_rejected" ||
          account.lastError === "secret_expired"
        )
          continue;
      }
      active.push({
        key: integration.connection
          ? integration.key
          : accountRef(integration, account),
        mode: "inject",
        hosts: integration.connection
          ? Object.values(providers[integration.connection.provider].hosts)
          : (config?.apiHosts ?? []),
        placeholder: account.placeholder,
        value:
          account.status === "connected" &&
          (integration.connection !== null || config !== null)
            ? token
            : undefined,
        oauth: {
          accountId: account.id,
          allowReveal:
            !integration.connection && (config?.allowReveal ?? false),
        },
      });
    }
    secretRuntime.publish(active, "oauth");
  }

  public async ensure(
    ref: string,
    reveal: boolean,
  ): Promise<Result<void, OAuthError>> {
    const found = this.#find(ref);
    if (found === undefined) return notFound();
    const { integration, account } = found;
    const config = integration.activeConfiguration;
    if (config === null && integration.connection === null)
      return oauthError(
        "OAUTH_NOT_READY",
        "Approve the integration in Settings first.",
      );
    if (reveal && config?.allowReveal !== true)
      return err(oauthRevealDeniedError());
    if (account.status !== "connected" || account.encryptedAccessToken === null)
      return err(oauthReconnectError());
    if (!needsRefresh(account)) return ok(undefined);
    let flight = this.#flights.get(account.id);
    if (flight === undefined) {
      const started = this.run(integration.id, () =>
        this.#refresh(account.id, integration.id),
      );
      this.#flights.set(account.id, started);
      void started
        .finally(() => {
          if (this.#flights.get(account.id) === started)
            this.#flights.delete(account.id);
        })
        .catch(() => {});
      flight = started;
    }
    const result = await flight;
    if (result.isErr() || !reveal) return result;
    const current = findIntegration(this.#deps.database, integration.id);
    return current?.activeConfiguration?.allowReveal === true
      ? result
      : err(oauthRevealDeniedError());
  }

  #find(ref: string) {
    const parsed = ref.startsWith("connection:")
      ? { key: ref, number: 1 }
      : parseAccountRef(ref);
    if (parsed === undefined) return undefined;
    const integration = this.#deps.database
      .select()
      .from(oauthIntegrationTable)
      .where(eq(oauthIntegrationTable.key, parsed.key))
      .get();
    if (
      integration === undefined ||
      integration.deletedAt !== null ||
      (integration.connection !== null &&
        !integration.connection.access.commands)
    )
      return undefined;
    const account = this.#deps.database
      .select()
      .from(oauthAccountTable)
      .where(
        and(
          eq(oauthAccountTable.integrationId, integration.id),
          eq(oauthAccountTable.number, parsed.number),
        ),
      )
      .get();
    return account === undefined ? undefined : { integration, account };
  }

  #account(accountId: string): OAuthAccountRow | undefined {
    return this.#deps.database
      .select()
      .from(oauthAccountTable)
      .where(eq(oauthAccountTable.id, accountId))
      .get();
  }

  public async prepareConnection(
    id: string,
    accountId: string,
    rejectedGeneration?: number,
  ) {
    return this.run(id, () => this.#refresh(accountId, id, rejectedGeneration));
  }

  public expireConnection(account: OAuthAccountRow) {
    this.#deps.database.transaction(() => {
      this.#markReconnect(account, "grant_rejected");
      restartNotionWatches(this.#deps.database, account.integrationId);
    });
  }

  async #refresh(
    accountId: string,
    integrationId: string,
    rejectedGeneration?: number,
  ): Promise<Result<void, OAuthError>> {
    const { database, secretCipher, oauthHttp } = this.#deps;
    const integration = findIntegration(database, integrationId);
    const account = this.#account(accountId);
    if (integration === undefined || account === undefined) return notFound();
    if (account.status !== "connected" || account.encryptedAccessToken === null)
      return err(oauthReconnectError());
    if (
      !needsRefresh(account) &&
      account.tokenGeneration !== rejectedGeneration
    )
      return ok(undefined);
    if (account.encryptedRefreshToken === null) {
      this.#markReconnect(account, "token_expired");
      return err(oauthReconnectError());
    }
    if (account.retryAt !== null && account.retryAt.getTime() > Date.now())
      return upstreamUnavailable();
    const ready = readyConfiguration(integration);
    if (ready.isErr()) return err(ready.error);
    const config = ready.value;
    try {
      const credential = integration.connection
        ? oauthCredential(integration.connection.provider)
        : undefined;
      const refreshed = await refreshTokens(
        config,
        clientCredentials(integration, secretCipher),
        {
          refreshToken: secretCipher.decrypt(
            account.encryptedRefreshToken,
            tokenIdentity(accountId, "refresh"),
          ),
        },
        credential?.tokenHttp?.(oauthHttp) ?? oauthHttp,
      );
      const currentIntegration = findIntegration(database, integrationId);
      const currentAccount = this.#account(accountId);
      if (
        currentIntegration?.configurationVersion !==
          integration.configurationVersion ||
        currentAccount?.tokenGeneration !== account.tokenGeneration
      )
        return oauthError(
          "OAUTH_CHANGED",
          "The account changed while refreshing. Try the operation again.",
        );
      const now = new Date();
      database
        .update(oauthAccountTable)
        .set({
          encryptedAccessToken: secretCipher.encrypt(
            refreshed.accessToken,
            tokenIdentity(accountId, "access"),
          ),
          encryptedRefreshToken:
            refreshed.refreshToken === null
              ? account.encryptedRefreshToken
              : secretCipher.encrypt(
                  refreshed.refreshToken,
                  tokenIdentity(accountId, "refresh"),
                ),
          expiresAt: refreshed.expiresAt,
          issuedAt: now,
          grantedScopes: refreshed.scopes ?? account.grantedScopes,
          lastError: null,
          lastErrorAt: null,
          retryAt: null,
          tokenGeneration: account.tokenGeneration + 1,
          updatedAt: now,
        })
        .where(
          and(
            eq(oauthAccountTable.id, accountId),
            eq(oauthAccountTable.tokenGeneration, account.tokenGeneration),
          ),
        )
        .run();
      this.publish();
      return ok(undefined);
    } catch (error) {
      const code = error instanceof OAuthProtocolError ? error.code : undefined;
      if (code === "admin_required") {
        this.#markReconnect(account, "admin_required");
        return oauthError(
          "OAUTH_ADMIN_REQUIRED",
          "Ask a Microsoft administrator to approve the app, then sign in again.",
        );
      }
      if (code === "reconnect_required") {
        this.#markReconnect(account, "grant_rejected");
        return err(oauthReconnectError());
      }
      const lastError: OAuthLastError =
        code === "secret_expired"
          ? "secret_expired"
          : code === "client_rejected"
            ? "client_rejected"
            : code === "upstream_rejected"
              ? "request_rejected"
              : "service_unavailable";
      const now = Date.now();
      database
        .update(oauthAccountTable)
        .set({
          lastError,
          lastErrorAt: new Date(now),
          retryAt: new Date(now + RETRY_DELAY_MS),
          updatedAt: new Date(now),
        })
        .where(
          and(
            eq(oauthAccountTable.id, accountId),
            eq(oauthAccountTable.tokenGeneration, account.tokenGeneration),
          ),
        )
        .run();
      if (
        (lastError === "client_rejected" || lastError === "secret_expired") &&
        integration.connection
      )
        this.publish();
      if (lastError === "secret_expired")
        return oauthError(
          "OAUTH_SECRET_EXPIRED",
          "Replace the expired secret in Settings.",
        );
      if (lastError === "client_rejected")
        return oauthError(
          "OAUTH_NOT_READY",
          "The service rejected the client credentials. Check the client settings in Settings.",
        );
      if (lastError === "request_rejected")
        return oauthError(
          "OAUTH_UPSTREAM",
          "The service rejected the token refresh. Try again later or reconnect the account in Settings.",
        );
      return upstreamUnavailable();
    }
  }

  #markReconnect(account: OAuthAccountRow, lastError: OAuthLastError): void {
    const now = new Date();
    this.#deps.database
      .update(oauthAccountTable)
      .set({
        status: "reconnect",
        encryptedAccessToken: null,
        encryptedRefreshToken: null,
        lastError,
        lastErrorAt: now,
        retryAt: null,
        tokenGeneration: account.tokenGeneration + 1,
        updatedAt: now,
      })
      .where(
        and(
          eq(oauthAccountTable.id, account.id),
          eq(oauthAccountTable.tokenGeneration, account.tokenGeneration),
        ),
      )
      .run();
    this.publish();
  }
}

const RETRY_DELAY_MS = 10_000;
const REFRESH_SKEW_MS = 120_000;

function needsRefresh(account: OAuthAccountRow): boolean {
  if (account.expiresAt === null) return false;
  if (account.encryptedRefreshToken === null)
    return account.expiresAt.getTime() <= Date.now();
  const lifetime = account.expiresAt.getTime() - account.issuedAt.getTime();
  const skew = Math.min(REFRESH_SKEW_MS, Math.max(0, lifetime / 10));
  return account.expiresAt.getTime() - Date.now() <= skew;
}

function notFound() {
  return oauthError("OAUTH_NOT_FOUND", "The OAuth account does not exist.");
}

function upstreamUnavailable() {
  return oauthError(
    "OAUTH_UPSTREAM",
    "The OAuth service is temporarily unavailable. Try again shortly.",
  );
}

declare global {
  var sharedOAuthRuntimes: Map<string, OAuthRuntime> | undefined;
}

export function getSharedOAuthRuntime(
  root: string,
  deps: OAuthRuntimeDependencies,
): OAuthRuntime {
  globalThis.sharedOAuthRuntimes ??= new Map();
  let runtime = globalThis.sharedOAuthRuntimes.get(root);
  if (runtime === undefined) {
    runtime = new OAuthRuntime(deps);
    globalThis.sharedOAuthRuntimes.set(root, runtime);
  } else {
    runtime.configure(deps);
  }
  return runtime;
}
