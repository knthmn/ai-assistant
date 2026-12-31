import { createHash, randomBytes } from "node:crypto";

import { and, count, eq, isNull, lt } from "drizzle-orm";
import { err, ok, type Result } from "neverthrow";
import { v7 } from "uuid";

import { toolPermissions } from "@/definitions/connection.defn";
import {
  changesOAuthCredentials,
  changesOAuthIdentity,
  OAUTH_CALLBACK_PATH,
  oauthConfigurationEqual,
  OAuthClientInput,
  OAuthCompleteInput,
  OAuthConnectInput,
  OAuthDeclareInput,
  OAuthRenameInput,
  OAuthRevisionInput,
  type OAuthAccountDto,
  type OAuthCompleteOutput,
  type OAuthConnectOutput,
  type OAuthDisconnectOutput,
  type OAuthError,
  type OAuthIntegrationDto,
  type OAuthListDto,
} from "@/definitions/oauth.defn";
import { oauthCredential, providers } from "@/server/connections/providers";
import type { Cradle } from "@/server/cradle";
import {
  oauthAccountTable,
  oauthFlowTable,
  oauthIntegrationTable,
} from "@/server/database/oauth.schema";
import { resolveConfiguration } from "@/server/oauth/declaration";
import { resolveIdentity } from "@/server/oauth/identity";
import {
  accountDto,
  clientCredentials,
  clientIdentity,
  findIntegration,
  flowIdentity,
  integrationDto,
  integrationRows,
  oauthError,
  protocolResult,
  readyConfiguration,
  tokenIdentity,
  type OAuthAccountRow,
  type OAuthIntegrationRow,
} from "@/server/oauth/store";
import {
  exchangeCode,
  requestScopes,
  revokeToken,
} from "@/server/oauth/tokenExchange";
import { newSecretPlaceholder } from "@/server/secrets/SecretRuntime";
import { changeRead } from "@/server/watches/store";

export const OAUTH_MAX_INTEGRATIONS = 50;
export const OAUTH_MAX_ACCOUNTS = 20;
const MAX_FLOWS_PER_SESSION = 10;
const FLOW_LIFETIME_MS = 10 * 60_000;

export class OAuthService {
  constructor(private deps: Cradle) {}

  public list(): OAuthListDto {
    const integrations = integrationRows(this.deps.database).filter(
      (x) => x.connection === null,
    );
    const allAccounts = this.deps.database
      .select()
      .from(oauthAccountTable)
      .all();
    const groups = Map.groupBy(allAccounts, (account) => account.integrationId);
    return {
      redirectUri: this.#redirectUri(),
      integrations: integrations.map((row) =>
        integrationDto(row, groups.get(row.id) ?? []),
      ),
    };
  }

  public async declare(
    input: OAuthDeclareInput,
  ): Promise<
    Result<{ integration: OAuthIntegrationDto; outcome: string }, OAuthError>
  > {
    const parsed = OAuthDeclareInput.safeParse(input);
    if (!parsed.success)
      return oauthError(
        "OAUTH_INVALID",
        "Check the OAuth declaration fields and limits.",
      );
    const resolved = await protocolResult(() =>
      resolveConfiguration(parsed.data.configuration, this.deps.oauthHttp),
    );
    if (resolved.isErr()) return err(resolved.error);
    const configuration = resolved.value;
    const scopes = [...new Set(parsed.data.scopes)].sort();
    const { database } = this.deps;
    const previous = database
      .select()
      .from(oauthIntegrationTable)
      .where(eq(oauthIntegrationTable.key, parsed.data.key))
      .get();
    return this.deps.oauthRuntime.run(
      previous?.id ?? `declare:${parsed.data.key}`,
      () => {
        const existing = database
          .select()
          .from(oauthIntegrationTable)
          .where(eq(oauthIntegrationTable.key, parsed.data.key))
          .get();
        if (existing?.deletedAt !== null && existing !== undefined) {
          return oauthError(
            "OAUTH_INVALID",
            "This integration key is retired. Choose a new key.",
          );
        }
        let row: OAuthIntegrationRow;
        let outcome: string;
        if (existing === undefined) {
          const total =
            database
              .select({ total: count() })
              .from(oauthIntegrationTable)
              .where(
                and(
                  isNull(oauthIntegrationTable.deletedAt),
                  isNull(oauthIntegrationTable.connection),
                ),
              )
              .get()?.total ?? 0;
          if (total >= OAUTH_MAX_INTEGRATIONS)
            return oauthError(
              "OAUTH_INVALID",
              `There are already ${String(OAUTH_MAX_INTEGRATIONS)} OAuth integrations.`,
            );
          row = database
            .insert(oauthIntegrationTable)
            .values({
              id: v7(),
              key: parsed.data.key,
              description: parsed.data.description,
              scopes,
              activeConfiguration: null,
              pendingConfiguration: configuration,
              clientId: null,
              encryptedClientSecret: null,
              revision: 1,
              configurationVersion: 1,
              nextAccountNumber: 1,
              updatedAt: new Date(),
            })
            .returning()
            .get();
          outcome = "created";
        } else {
          const pending = oauthConfigurationEqual(
            existing.activeConfiguration,
            configuration,
          )
            ? null
            : configuration;
          const changed =
            !oauthConfigurationEqual(existing.pendingConfiguration, pending) ||
            !oauthConfigurationEqual(existing.scopes, scopes) ||
            existing.description !== parsed.data.description;
          if (!changed)
            return ok({
              integration: this.#dto(existing),
              outcome: "unchanged",
            });
          row = database
            .update(oauthIntegrationTable)
            .set({
              pendingConfiguration: pending,
              scopes,
              description: parsed.data.description,
              revision: existing.revision + 1,
              updatedAt: new Date(),
            })
            .where(eq(oauthIntegrationTable.id, existing.id))
            .returning()
            .get();
          outcome = pending === null ? "updated" : "proposed";
        }
        return ok({ integration: this.#dto(row), outcome });
      },
    );
  }

  public approve(
    input: OAuthRevisionInput,
  ): Promise<Result<OAuthIntegrationDto, OAuthError>> {
    return this.#changeIntegration(input, (row) => {
      if (row.pendingConfiguration === null)
        return oauthError(
          "OAUTH_CHANGED",
          "There is no pending configuration to approve.",
        );
      const active = row.activeConfiguration;
      const pending = row.pendingConfiguration;
      const changed =
        active !== null && changesOAuthCredentials(active, pending);
      const identityChanged =
        active !== null && changesOAuthIdentity(active, pending);
      this.deps.database.transaction(() => {
        if (changed) this.#invalidate(row.id);
        if (identityChanged) {
          this.deps.database
            .update(oauthAccountTable)
            .set({ identityKey: null })
            .where(eq(oauthAccountTable.integrationId, row.id))
            .run();
        }
        this.#updateIntegration(row, {
          activeConfiguration: row.pendingConfiguration,
          pendingConfiguration: null,
          configurationVersion: row.configurationVersion + 1,
        });
        this.#deleteFlows(row.id);
      });
      return ok(undefined);
    });
  }

  public reject(
    input: OAuthRevisionInput,
  ): Promise<Result<OAuthIntegrationDto, OAuthError>> {
    return this.#changeIntegration(input, (row) => {
      if (row.pendingConfiguration === null)
        return oauthError(
          "OAUTH_CHANGED",
          "There is no pending configuration to reject.",
        );
      this.#updateIntegration(row, { pendingConfiguration: null });
      return ok(undefined);
    });
  }

  public setClient(
    input: OAuthClientInput,
  ): Promise<Result<OAuthIntegrationDto, OAuthError>> {
    const parsed = OAuthClientInput.safeParse(input);
    if (!parsed.success || parsed.data.clientSecret?.includes("\0")) {
      return Promise.resolve(
        oauthError(
          "OAUTH_INVALID",
          "Enter a client ID and a client secret without NUL characters.",
        ),
      );
    }
    return this.#changeIntegration(parsed.data, (row) => {
      const changedId = row.clientId !== parsed.data.clientId;
      this.deps.database.transaction(() => {
        if (changedId) this.#invalidate(row.id);
        this.#deleteFlows(row.id);
        this.#updateIntegration(row, {
          clientId: parsed.data.clientId,
          encryptedClientSecret:
            parsed.data.clientSecret === undefined
              ? row.encryptedClientSecret
              : this.deps.secretCipher.encrypt(
                  parsed.data.clientSecret,
                  clientIdentity(row.id),
                ),
          configurationVersion: row.configurationVersion + 1,
        });
      });
      return ok(undefined);
    });
  }

  public clearClientSecret(
    input: OAuthRevisionInput,
  ): Promise<Result<OAuthIntegrationDto, OAuthError>> {
    return this.#changeIntegration(input, (row) => {
      this.#deleteFlows(row.id);
      this.#updateIntegration(row, {
        encryptedClientSecret: null,
        configurationVersion: row.configurationVersion + 1,
      });
      return ok(undefined);
    });
  }

  public disableReveal(
    input: OAuthRevisionInput,
  ): Promise<Result<OAuthIntegrationDto, OAuthError>> {
    return this.#changeIntegration(input, (row) => {
      this.#deleteFlows(row.id);
      this.#updateIntegration(row, {
        activeConfiguration:
          row.activeConfiguration === null
            ? null
            : { ...row.activeConfiguration, allowReveal: false },
        pendingConfiguration:
          row.pendingConfiguration === null
            ? null
            : { ...row.pendingConfiguration, allowReveal: false },
        configurationVersion: row.configurationVersion + 1,
      });
      return ok(undefined);
    });
  }

  public async startConnect(
    input: OAuthConnectInput,
    sessionToken: string,
  ): Promise<Result<OAuthConnectOutput, OAuthError>> {
    const parsed = OAuthConnectInput.safeParse(input);
    if (!parsed.success)
      return oauthError(
        "OAUTH_INVALID",
        "Choose an OAuth integration to connect.",
      );
    return this.deps.oauthRuntime.run(parsed.data.integrationId, () => {
      const row = findIntegration(
        this.deps.database,
        parsed.data.integrationId,
      );
      if (row === undefined || row.connection !== null)
        return oauthError(
          "OAUTH_NOT_FOUND",
          "The integration no longer exists.",
        );
      const ready = readyConfiguration(row);
      if (ready.isErr()) return err(ready.error);
      if (parsed.data.accountId !== undefined) {
        const account = this.#account(parsed.data.accountId);
        if (account?.integrationId !== row.id)
          return oauthError("OAUTH_NOT_FOUND", "The account no longer exists.");
      }
      return this.beginFlow(row, parsed.data.accountId, sessionToken);
    });
  }

  public beginFlow(
    row: OAuthIntegrationRow,
    accountId: string | undefined,
    sessionToken: string,
  ): Result<OAuthConnectOutput, OAuthError> {
    const ready = readyConfiguration(row);
    if (ready.isErr()) return err(ready.error);
    const { database } = this.deps;
    database
      .delete(oauthFlowTable)
      .where(lt(oauthFlowTable.expiresAt, new Date()))
      .run();
    const sessionHash = hash(sessionToken);
    const outstanding =
      database
        .select({ total: count() })
        .from(oauthFlowTable)
        .where(eq(oauthFlowTable.sessionHash, sessionHash))
        .get()?.total ?? 0;
    if (outstanding >= MAX_FLOWS_PER_SESSION)
      return oauthError(
        "OAUTH_INVALID",
        "Finish an existing account connection or wait ten minutes.",
      );
    const config = ready.value;
    const state = randomBytes(32).toString("base64url");
    const stateHash = hash(state);
    const verifier = config.pkce ? randomBytes(32).toString("base64url") : null;
    const nonce =
      config.identity.type === "oidc"
        ? randomBytes(32).toString("base64url")
        : null;
    const scopes = row.scopes;
    const scope = requestScopes(config, scopes);
    const url = new URL(config.authorizationEndpoint);
    for (const [key, value] of Object.entries(config.authorizationParams))
      url.searchParams.set(key, value);
    url.searchParams.set("response_type", "code");
    url.searchParams.set("client_id", row.clientId ?? "");
    url.searchParams.set("redirect_uri", this.#redirectUri());
    url.searchParams.set("state", state);
    if (scope !== undefined) url.searchParams.set("scope", scope);
    if (verifier !== null) {
      url.searchParams.set("code_challenge", hash(verifier));
      url.searchParams.set("code_challenge_method", "S256");
    }
    if (nonce !== null) url.searchParams.set("nonce", nonce);
    database
      .insert(oauthFlowTable)
      .values({
        stateHash,
        sessionHash,
        integrationId: row.id,
        accountId: accountId ?? null,
        configurationVersion: row.configurationVersion,
        scopes,
        redirectUri: this.#redirectUri(),
        encryptedVerifier:
          verifier === null
            ? null
            : this.deps.secretCipher.encrypt(verifier, flowIdentity(stateHash)),
        nonce,
        expiresAt: new Date(Date.now() + FLOW_LIFETIME_MS),
      })
      .run();
    return ok({ url: url.href });
  }

  public async completeConnect(
    input: OAuthCompleteInput,
    sessionToken: string,
  ): Promise<Result<OAuthCompleteOutput, OAuthError>> {
    const parsed = OAuthCompleteInput.safeParse(input);
    if (!parsed.success)
      return oauthError(
        "OAUTH_FLOW_INVALID",
        "Start Connect account again from Settings.",
      );
    const stateHash = hash(parsed.data.state);
    const flow = this.deps.database
      .select()
      .from(oauthFlowTable)
      .where(eq(oauthFlowTable.stateHash, stateHash))
      .get();
    // bearer:disable javascript_lang_observable_timing
    if (flow === undefined || flow.sessionHash !== hash(sessionToken))
      return oauthError(
        "OAUTH_FLOW_INVALID",
        "Start Connect account again from Settings.",
      );
    return this.deps.oauthRuntime.run(flow.integrationId, async () => {
      const claimed = this.deps.database
        .delete(oauthFlowTable)
        .where(
          and(
            eq(oauthFlowTable.stateHash, stateHash),
            eq(oauthFlowTable.sessionHash, hash(sessionToken)),
          ),
        )
        .returning()
        .get();
      const integration = findIntegration(
        this.deps.database,
        flow.integrationId,
      );
      if (
        claimed === undefined ||
        claimed.expiresAt.getTime() <= Date.now() ||
        integration === undefined ||
        integration.configurationVersion !== claimed.configurationVersion
      ) {
        return oauthError(
          "OAUTH_FLOW_INVALID",
          "This connection expired or its configuration changed. Start Connect account again.",
        );
      }
      if (
        integration.connection?.provider === "outlook" &&
        parsed.data.error === "admin_consent_required"
      )
        return oauthError(
          "OAUTH_ADMIN_REQUIRED",
          "Ask an administrator to approve this Microsoft app.",
        );
      if (parsed.data.error !== undefined)
        return oauthError(
          "OAUTH_INVALID",
          "Authorization was not completed. Return to Settings to try again.",
        );
      if (parsed.data.code === undefined)
        return oauthError(
          "OAUTH_FLOW_INVALID",
          "The service did not return an authorization code. Start Connect account again.",
        );
      const ready = readyConfiguration(integration);
      if (ready.isErr()) return err(ready.error);
      const config = ready.value;
      const verifier =
        claimed.encryptedVerifier === null
          ? null
          : this.deps.secretCipher.decrypt(
              claimed.encryptedVerifier,
              flowIdentity(stateHash),
            );
      const credential = integration.connection
        ? oauthCredential(integration.connection.provider)
        : undefined;
      const code = parsed.data.code;
      const tokens = await protocolResult(() =>
        exchangeCode(
          config,
          clientCredentials(integration, this.deps.secretCipher),
          {
            code,
            redirectUri: claimed.redirectUri,
            ...(verifier === null ? {} : { verifier }),
          },
          credential?.tokenHttp?.(this.deps.oauthHttp) ?? this.deps.oauthHttp,
        ),
      );
      if (tokens.isErr()) {
        if (
          integration.connection &&
          claimed.accountId &&
          (tokens.error.type === "OAUTH_NOT_READY" ||
            tokens.error.type === "OAUTH_SECRET_EXPIRED")
        ) {
          this.deps.database
            .update(oauthAccountTable)
            .set({
              lastError:
                tokens.error.type === "OAUTH_SECRET_EXPIRED"
                  ? "secret_expired"
                  : "client_rejected",
              lastErrorAt: new Date(),
            })
            .where(eq(oauthAccountTable.id, claimed.accountId))
            .run();
          this.deps.oauthRuntime.publish();
        }
        return err(tokens.error);
      }
      const identity = await protocolResult(() =>
        resolveIdentity(
          config,
          tokens.value,
          {
            clientId: integration.clientId ?? "",
            validateIssuer: credential?.validateIssuer,
            ...(claimed.nonce === null ? {} : { nonce: claimed.nonce }),
          },
          this.deps.oauthHttp,
        ),
      );
      if (identity.isErr()) return err(identity.error);
      if (integration.connection !== null) {
        if (
          identity.value.key === null ||
          !identity.value.name ||
          tokens.value.scopes === null ||
          tokens.value.refreshToken === null
        )
          return oauthError(
            "OAUTH_UPSTREAM",
            `${providers[integration.connection.provider].label} did not return the account and offline permissions. Sign in again.`,
          );
        identity.value.key = JSON.stringify(identity.value.key);
        const duplicate = this.deps.database
          .select()
          .from(oauthAccountTable)
          .innerJoin(
            oauthIntegrationTable,
            eq(oauthIntegrationTable.id, oauthAccountTable.integrationId),
          )
          .where(eq(oauthAccountTable.identityKey, identity.value.key))
          .all()
          .some(
            (x) =>
              x.oauth_integration.connection?.provider ===
                integration.connection?.provider &&
              x.oauth_account.id !== claimed.accountId,
          );
        if (duplicate)
          return oauthError(
            "OAUTH_DUPLICATE",
            "This account is already connected.",
          );
      }
      const previous =
        claimed.accountId === null
          ? undefined
          : this.#account(claimed.accountId);
      if (
        claimed.accountId !== null &&
        previous?.integrationId !== integration.id
      )
        return oauthError(
          "OAUTH_CHANGED",
          "The account was disconnected. Start Connect account again.",
        );
      if (
        previous !== undefined &&
        previous.identityKey !== null &&
        previous.identityKey !== identity.value.key
      ) {
        return oauthError(
          "OAUTH_IDENTITY_MISMATCH",
          "Reconnect with the original account. Use Connect account to add another identity.",
        );
      }
      const same =
        identity.value.key === null
          ? undefined
          : this.deps.database
              .select()
              .from(oauthAccountTable)
              .where(
                and(
                  eq(oauthAccountTable.integrationId, integration.id),
                  eq(oauthAccountTable.identityKey, identity.value.key),
                ),
              )
              .get();
      if (
        previous !== undefined &&
        same !== undefined &&
        previous.id !== same.id
      )
        return oauthError(
          "OAUTH_IDENTITY_MISMATCH",
          "This identity is linked as another account. Reconnect that account instead.",
        );
      const target = previous ?? same;
      const accounts = this.#accounts(integration.id);
      if (target === undefined && accounts.length >= OAUTH_MAX_ACCOUNTS)
        return oauthError(
          "OAUTH_INVALID",
          `This integration already has ${String(OAUTH_MAX_ACCOUNTS)} accounts.`,
        );
      const now = new Date();
      const id = target?.id ?? v7();
      const current = findIntegration(this.deps.database, integration.id);
      if (current?.configurationVersion !== integration.configurationVersion)
        return oauthError(
          "OAUTH_CHANGED",
          "The configuration changed. Start Connect account again.",
        );
      const account = this.deps.database.transaction(() => {
        if (integration.connection) {
          const access = { ...integration.connection.requested };
          const allowed = oauthCredential(
            integration.connection.provider,
          ).grantedKeys(tokens.value.scopes ?? []);
          const declined = toolPermissions.filter(
            (key) => access[key] && !allowed.includes(key),
          );
          for (const key of declined) access[key] = false;
          if (integration.connection.access.read !== access.read)
            changeRead(this.deps.database, integration.id, access.read);
          this.#updateIntegration(current, {
            connection: {
              ...integration.connection,
              access,
              requested: access,
              ...(integration.connection.provider === "google"
                ? { declined }
                : {}),
            },
            configurationVersion: current.configurationVersion + 1,
          });
        }
        const values = {
          identityKey: identity.value.key,
          name:
            target?.needsName === false && !integration.connection
              ? target.name
              : (identity.value.name ?? ""),
          needsName: target?.needsName === false ? false : !identity.value.name,
          grantedScopes: tokens.value.scopes ?? claimed.scopes,
          encryptedAccessToken: this.deps.secretCipher.encrypt(
            tokens.value.accessToken,
            tokenIdentity(id, "access"),
          ),
          encryptedRefreshToken:
            tokens.value.refreshToken === null
              ? (target?.encryptedRefreshToken ?? null)
              : this.deps.secretCipher.encrypt(
                  tokens.value.refreshToken,
                  tokenIdentity(id, "refresh"),
                ),
          expiresAt: tokens.value.expiresAt,
          issuedAt: now,
          status: "connected" as const,
          lastError: null,
          lastErrorAt: null,
          retryAt: null,
          revision: (target?.revision ?? 0) + 1,
          tokenGeneration: (target?.tokenGeneration ?? 0) + 1,
          updatedAt: now,
        };
        if (target !== undefined)
          return this.deps.database
            .update(oauthAccountTable)
            .set(values)
            .where(eq(oauthAccountTable.id, target.id))
            .returning()
            .get();
        if (!integration.connection)
          this.deps.database
            .update(oauthIntegrationTable)
            .set({
              nextAccountNumber: integration.nextAccountNumber + 1,
              revision: current.revision + 1,
              updatedAt: now,
            })
            .where(eq(oauthIntegrationTable.id, integration.id))
            .run();
        return this.deps.database
          .insert(oauthAccountTable)
          .values({
            ...values,
            id,
            integrationId: integration.id,
            number: integration.nextAccountNumber,
            placeholder: newSecretPlaceholder(),
          })
          .returning()
          .get();
      });
      this.deps.oauthRuntime.publish();
      this.deps.watchCheck.request(integration.id);
      this.deps.watchDelivery.notify();
      return ok({
        integrationId: integration.id,
        ...(integration.connection ? { connection: true } : {}),
        accountId: account.id,
        needsName: account.needsName,
      });
    });
  }

  public async renameAccount(
    input: OAuthRenameInput,
  ): Promise<Result<OAuthAccountDto, OAuthError>> {
    const parsed = OAuthRenameInput.safeParse(input);
    if (!parsed.success)
      return oauthError(
        "OAUTH_INVALID",
        "Enter an account name with at most 200 characters.",
      );
    const account = this.#account(parsed.data.id);
    if (account === undefined)
      return oauthError("OAUTH_NOT_FOUND", "The account no longer exists.");
    return this.deps.oauthRuntime.run(account.integrationId, () => {
      const row = this.#account(parsed.data.id);
      const integration = findIntegration(
        this.deps.database,
        account.integrationId,
      );
      if (
        row === undefined ||
        integration === undefined ||
        integration.connection !== null
      )
        return oauthError("OAUTH_NOT_FOUND", "The account no longer exists.");
      if (row.revision !== parsed.data.revision)
        return oauthError(
          "OAUTH_CHANGED",
          "The account changed. Reload Settings.",
        );
      const changed = this.deps.database
        .update(oauthAccountTable)
        .set({
          name: parsed.data.name,
          needsName: false,
          revision: row.revision + 1,
          updatedAt: new Date(),
        })
        .where(eq(oauthAccountTable.id, row.id))
        .returning()
        .get();
      return ok(accountDto(changed, integration));
    });
  }

  public async disconnectAccount(
    input: OAuthRevisionInput,
  ): Promise<Result<OAuthDisconnectOutput, OAuthError>> {
    const parsed = OAuthRevisionInput.safeParse(input);
    if (!parsed.success)
      return oauthError("OAUTH_INVALID", "Choose an account to disconnect.");
    const account = this.#account(parsed.data.id);
    if (account === undefined)
      return oauthError("OAUTH_NOT_FOUND", "The account no longer exists.");
    return this.deps.oauthRuntime.run(account.integrationId, async () => {
      const row = this.#account(input.id);
      const integration = findIntegration(
        this.deps.database,
        account.integrationId,
      );
      if (
        row === undefined ||
        integration === undefined ||
        integration.connection !== null
      )
        return oauthError("OAUTH_NOT_FOUND", "The account no longer exists.");
      if (row.revision !== input.revision)
        return oauthError(
          "OAUTH_CHANGED",
          "The account changed. Reload Settings.",
        );
      this.deps.database.transaction(() => {
        this.deps.database
          .delete(oauthFlowTable)
          .where(eq(oauthFlowTable.accountId, row.id))
          .run();
        this.deps.database
          .delete(oauthAccountTable)
          .where(eq(oauthAccountTable.id, row.id))
          .run();
      });
      this.deps.oauthRuntime.publish();
      return ok({ revocationFailed: !(await this.revoke(integration, row)) });
    });
  }

  public async removeIntegration(
    input: OAuthRevisionInput,
  ): Promise<Result<OAuthDisconnectOutput, OAuthError>> {
    return this.deps.oauthRuntime.run(input.id, async () => {
      const integration = findIntegration(this.deps.database, input.id);
      if (integration === undefined || integration.connection !== null)
        return oauthError(
          "OAUTH_NOT_FOUND",
          "The integration no longer exists.",
        );
      if (integration.revision !== input.revision)
        return oauthError(
          "OAUTH_CHANGED",
          "The integration changed. Reload Settings.",
        );
      const accounts = this.#accounts(input.id);
      this.deps.database.transaction(() => {
        this.#deleteFlows(input.id);
        this.deps.database
          .delete(oauthAccountTable)
          .where(eq(oauthAccountTable.integrationId, input.id))
          .run();
        this.#updateIntegration(integration, {
          deletedAt: new Date(),
          clientId: null,
          encryptedClientSecret: null,
          activeConfiguration: null,
          pendingConfiguration: null,
          scopes: [],
          description: "",
          configurationVersion: integration.configurationVersion + 1,
        });
      });
      this.deps.oauthRuntime.publish();
      const revoked = await Promise.all(
        accounts.map((account) => this.revoke(integration, account)),
      );
      return ok({ revocationFailed: revoked.includes(false) });
    });
  }

  public async revoke(
    integration: OAuthIntegrationRow,
    account: OAuthAccountRow,
  ): Promise<boolean> {
    const config = integration.activeConfiguration;
    if (config?.revocationEndpoint === null || config === null) return true;
    const encrypted =
      account.encryptedRefreshToken ?? account.encryptedAccessToken;
    if (encrypted === null) return true;
    const kind = account.encryptedRefreshToken === null ? "access" : "refresh";
    const token = this.deps.secretCipher.decrypt(
      encrypted,
      tokenIdentity(account.id, kind),
    );
    const result = await protocolResult(() =>
      revokeToken(
        config,
        clientCredentials(integration, this.deps.secretCipher),
        { token },
        this.deps.oauthHttp,
      ),
    );
    return result.isOk();
  }

  #changeIntegration(
    input: OAuthRevisionInput,
    change: (row: OAuthIntegrationRow) => Result<void, OAuthError>,
  ): Promise<Result<OAuthIntegrationDto, OAuthError>> {
    return this.deps.oauthRuntime.run(input.id, () => {
      if (!OAuthRevisionInput.safeParse(input).success)
        return oauthError(
          "OAUTH_INVALID",
          "Choose the integration again in Settings.",
        );
      const row = findIntegration(this.deps.database, input.id);
      if (row === undefined || row.connection !== null)
        return oauthError(
          "OAUTH_NOT_FOUND",
          "The integration no longer exists.",
        );
      if (row.revision !== input.revision)
        return oauthError(
          "OAUTH_CHANGED",
          "The integration changed. Reload Settings and review it again.",
        );
      const result = change(row);
      if (result.isErr()) return err(result.error);
      this.deps.oauthRuntime.publish();
      const changed = findIntegration(this.deps.database, input.id);
      if (changed === undefined)
        return oauthError(
          "OAUTH_NOT_FOUND",
          "The integration no longer exists.",
        );
      return ok(this.#dto(changed));
    });
  }

  #invalidate(integrationId: string): void {
    const accounts = this.#accounts(integrationId);
    for (const account of accounts) {
      this.deps.database
        .update(oauthAccountTable)
        .set({
          encryptedAccessToken: null,
          encryptedRefreshToken: null,
          status: "reconnect",
          lastError: "configuration_changed",
          lastErrorAt: new Date(),
          retryAt: null,
          tokenGeneration: account.tokenGeneration + 1,
          revision: account.revision + 1,
          updatedAt: new Date(),
        })
        .where(eq(oauthAccountTable.id, account.id))
        .run();
    }
  }

  #deleteFlows(integrationId: string): void {
    this.deps.database
      .delete(oauthFlowTable)
      .where(eq(oauthFlowTable.integrationId, integrationId))
      .run();
  }

  #updateIntegration(
    row: OAuthIntegrationRow,
    values: Partial<OAuthIntegrationRow>,
  ): void {
    this.deps.database
      .update(oauthIntegrationTable)
      .set({ ...values, revision: row.revision + 1, updatedAt: new Date() })
      .where(eq(oauthIntegrationTable.id, row.id))
      .run();
  }

  #account(id: string): OAuthAccountRow | undefined {
    return this.deps.database
      .select()
      .from(oauthAccountTable)
      .where(eq(oauthAccountTable.id, id))
      .get();
  }

  #accounts(integrationId: string): OAuthAccountRow[] {
    return this.deps.database
      .select()
      .from(oauthAccountTable)
      .where(eq(oauthAccountTable.integrationId, integrationId))
      .all();
  }

  #dto(row: OAuthIntegrationRow): OAuthIntegrationDto {
    return integrationDto(row, this.#accounts(row.id));
  }

  #redirectUri(): string {
    return new URL(OAUTH_CALLBACK_PATH, this.deps.appOrigin).href;
  }
}

function hash(text: string): string {
  return createHash("sha256").update(text).digest("base64url");
}
