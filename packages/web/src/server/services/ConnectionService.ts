import {
  and,
  count,
  eq,
  isNotNull,
  isNull,
  like,
  lt,
  notInArray,
} from "drizzle-orm";
import { ok, type Result } from "neverthrow";
import { v7 } from "uuid";

import {
  ConnectionActionInput,
  needsSignIn,
  removedGrant,
  toolPermissions,
  type ConnectionAccess,
  type ConnectionListDto,
  type ConnectionProvider,
  type ConnectionResultDto,
} from "@/definitions/connection.defn";
import { OAUTH_CALLBACK_PATH, type OAuthError } from "@/definitions/oauth.defn";
import type { TokenCheck } from "@/server/connections/provider";
import {
  connectionDto,
  oauthCredential,
  providers,
} from "@/server/connections/providers";
import type { Cradle } from "@/server/cradle";
import {
  oauthAccountTable as accounts,
  oauthFlowTable as flows,
  oauthIntegrationTable as integrations,
} from "@/server/database/oauth.schema";
import {
  clientIdentity,
  oauthError,
  tokenIdentity,
  type OAuthIntegrationRow,
} from "@/server/oauth/store";
import { newSecretPlaceholder } from "@/server/secrets/SecretRuntime";
import { restartNotionWatches } from "@/server/watches/notionStore";
import {
  bold,
  deleteSource,
  changeRead,
  watchesOf,
} from "@/server/watches/store";

type Outcome = Result<ConnectionResultDto, OAuthError>;
type Rejection = Exclude<TokenCheck, { type: "ok" }>;
function rejectedToken({ type }: Rejection): Outcome {
  switch (type) {
    case "rejected":
      return oauthError("OAUTH_RECONNECT", "The service rejected this token.");
    case "personal":
      return oauthError(
        "OAUTH_INVALID",
        "Use the token of an internal connection, not a personal one.",
      );
    case "unavailable":
      return oauthError(
        "OAUTH_UPSTREAM",
        "Could not check the token. Try again later.",
      );
  }
}
function supported(
  provider: ConnectionProvider,
  access: ConnectionAccess,
): ConnectionAccess {
  const { permissions } = providers[provider];
  const result = { ...access };
  for (const key of toolPermissions) result[key] &&= permissions.includes(key);
  return result;
}
export class ConnectionService {
  constructor(private deps: Cradle) {}
  public list(): ConnectionListDto {
    const { database, appOrigin } = this.deps;
    return {
      redirectUri: new URL(OAUTH_CALLBACK_PATH, appOrigin).href,
      connections: database
        .select({ row: integrations, account: accounts })
        .from(integrations)
        .innerJoin(accounts, eq(accounts.integrationId, integrations.id))
        .where(
          and(
            isNotNull(integrations.connection),
            isNull(integrations.deletedAt),
          ),
        )
        .all()
        .map(({ row, account }) => connectionDto(row, account)),
    };
  }
  public async change(
    input: ConnectionActionInput,
    session: string,
  ): Promise<Outcome> {
    const parsed = ConnectionActionInput.safeParse(input);
    if (!parsed.success)
      return oauthError("OAUTH_INVALID", "Check the connection details.");
    const action = parsed.data;
    const { database, oauthRuntime, oauth, secretCipher } = this.deps;
    if (action.action === "create") return this.#create(action, session);
    if (action.action === "connect") return this.#connect(action);
    const stale = (revision: number) =>
      revision !== action.revision ||
      (action.action === "disconnect" &&
        (action.watchCount ?? 0) !== watchesOf(database, action.id).length);
    if (action.action === "disconnect") {
      const current = database
        .select({ revision: integrations.revision })
        .from(integrations)
        .where(eq(integrations.id, action.id))
        .get();
      if (current && !stale(current.revision))
        await this.deps.watchCheck.unregister(action.id);
    }
    const outcome = await oauthRuntime.run(
      action.id,
      async (): Promise<Outcome> => {
        const row = database
          .select()
          .from(integrations)
          .where(eq(integrations.id, action.id))
          .get();
        const account = database
          .select()
          .from(accounts)
          .where(eq(accounts.integrationId, action.id))
          .get();
        if (!row?.connection || row.deletedAt || !account)
          return oauthError(
            "OAUTH_NOT_FOUND",
            "Choose an existing connection.",
          );
        if (stale(row.revision))
          return oauthError(
            "OAUTH_CHANGED",
            "The connection changed. Reload Settings.",
          );
        const info = row.connection;
        const { credential } = providers[info.provider];
        const update = (values: Partial<OAuthIntegrationRow>) =>
          database
            .update(integrations)
            .set({
              ...values,
              updatedAt: new Date(),
              revision: row.revision + 1,
              configurationVersion: row.configurationVersion + 1,
            })
            .where(eq(integrations.id, row.id))
            .returning()
            .get();
        const saveAccount = (values: Partial<typeof account>) =>
          database
            .update(accounts)
            .set({ ...values, updatedAt: new Date() })
            .where(eq(accounts.id, account.id))
            .run();
        database.delete(flows).where(eq(flows.integrationId, row.id)).run();
        if (action.action === "disconnect") {
          database.transaction(() => {
            database.delete(accounts).where(eq(accounts.id, account.id)).run();
            for (const name of deleteSource(database, row.id))
              this.deps.activity.append({
                level: "info",
                text: `Deleted the watch ${bold(name)} with its account.`,
              });
            update({
              deletedAt: new Date(),
              encryptedClientSecret: null,
              clientId: null,
              description: "",
              activeConfiguration: null,
              scopes: [],
            });
          });
          oauthRuntime.publish();
          await this.deps.watchDelivery.withdraw({ connectionId: row.id });
          return ok({ revocationFailed: !(await oauth.revoke(row, account)) });
        }
        if (action.action === "rename") {
          update({ description: action.name });
          return ok({});
        }
        if (action.action === "token") {
          if (credential.type !== "token")
            return oauthError("OAUTH_INVALID", "This connection has no token.");
          const checked = await credential.check(
            this.deps.oauthHttp,
            action.token,
          );
          if (checked.type !== "ok") return rejectedToken(checked);
          if (checked.key !== account.identityKey)
            return oauthError(
              "OAUTH_IDENTITY_MISMATCH",
              "This token belongs to another connection.",
            );
          database.transaction(() => {
            const latest = database
              .select({ status: accounts.status })
              .from(accounts)
              .where(eq(accounts.id, account.id))
              .get();
            if (latest?.status !== "connected")
              restartNotionWatches(database, row.id);
            saveAccount({
              name: checked.account,
              encryptedAccessToken: secretCipher.encrypt(
                action.token,
                tokenIdentity(account.id, "access"),
              ),
              issuedAt: new Date(),
              status: "connected",
              lastError: null,
              lastErrorAt: null,
              tokenGeneration: account.tokenGeneration + 1,
            });
            update({});
          });
          oauthRuntime.publish();
          return ok({});
        }
        if (action.action === "client" && credential.type !== "oauth")
          return oauthError("OAUTH_INVALID", "This connection has no client.");
        const current = connectionDto(row, account);
        const requested =
          action.action === "access"
            ? supported(info.provider, action.access)
            : info.access;
        const newClient =
          action.action === "client" && action.clientId !== row.clientId;
        if (newClient && !action.clientSecret)
          return oauthError("OAUTH_INVALID", "Enter the new client secret.");
        const signIn =
          newClient ||
          (action.action === "access" &&
            credential.type === "oauth" &&
            (action.signIn || needsSignIn(current, requested)));
        const access = { ...requested };
        for (const key of info.declined ?? []) access[key] = false;
        if (signIn) {
          access.commands &&= info.access.commands;
          for (const key of toolPermissions) access[key] &&= !!info.access[key];
        }
        const revoke =
          newClient ||
          (info.provider !== "outlook" &&
            signIn &&
            removedGrant(current, requested));
        const changed = database.transaction(() => {
          if (revoke)
            saveAccount({
              status: "reconnect",
              lastError: "configuration_changed",
              encryptedAccessToken: null,
              encryptedRefreshToken: null,
              tokenGeneration: account.tokenGeneration + 1,
            });
          else if (
            action.action === "client" &&
            action.clientSecret &&
            (account.lastError === "client_rejected" ||
              account.lastError === "secret_expired")
          )
            saveAccount({ lastError: null, retryAt: null, lastErrorAt: null });
          if (info.access.commands && !access.commands)
            saveAccount({ placeholder: newSecretPlaceholder() });
          if (info.access.read !== access.read) {
            if (info.provider === "notion")
              restartNotionWatches(database, row.id);
            else changeRead(database, row.id, access.read);
          }
          return update({
            connection: {
              ...info,
              access,
              requested,
              ...(action.action === "access" && info.declined
                ? { declined: info.declined.filter((key) => requested[key]) }
                : {}),
              ...(action.action === "client" &&
              action.clientSecret &&
              info.provider === "outlook"
                ? { secretExpires: action.secretExpires }
                : {}),
            },
            scopes:
              credential.type === "oauth" ? credential.scopes(requested) : [],
            ...(action.action === "client"
              ? {
                  clientId: action.clientId,
                  encryptedClientSecret: action.clientSecret
                    ? secretCipher.encrypt(
                        action.clientSecret,
                        clientIdentity(row.id),
                      )
                    : row.encryptedClientSecret,
                }
              : {}),
          });
        });
        oauthRuntime.publish();
        if (revoke && !(await oauth.revoke(row, account)))
          return ok({ revocationFailed: true });
        if (!signIn) return ok({});
        return oauth.beginFlow(changed, account.id, session);
      },
    );
    this.deps.watchCheck.request(action.id);
    this.deps.watchDelivery.notify();
    return outcome;
  }
  #nextKey(provider: ConnectionProvider) {
    const prefix = `connection:${provider}/`;
    const total =
      this.deps.database
        .select({ n: count() })
        .from(integrations)
        .where(like(integrations.key, `${prefix}%`))
        .get()?.n ?? 0;
    return prefix + String(total + 1);
  }
  async #connect(
    input: Extract<ConnectionActionInput, { action: "connect" }>,
  ): Promise<Outcome> {
    const { database, oauthHttp, oauthRuntime, secretCipher } = this.deps;
    const { credential } = providers[input.provider];
    if (credential.type !== "token")
      return oauthError("OAUTH_INVALID", "This service has no token.");
    const checked = await credential.check(oauthHttp, input.token);
    if (checked.type !== "ok") return rejectedToken(checked);
    const access = supported(input.provider, input.access);
    const result = database.transaction((): ConnectionResultDto => {
      const existing = database
        .select({ row: integrations })
        .from(integrations)
        .innerJoin(accounts, eq(accounts.integrationId, integrations.id))
        .where(
          and(
            eq(accounts.identityKey, checked.key),
            like(integrations.key, `connection:${input.provider}/%`),
          ),
        )
        .get();
      if (existing) return { existingId: existing.row.id };
      const now = new Date();
      const id = v7();
      const accountId = v7();
      database
        .insert(integrations)
        .values({
          id,
          key: this.#nextKey(input.provider),
          connection: { provider: input.provider, requested: access, access },
          description: checked.name.slice(0, 200),
          configurationVersion: 1,
          revision: 1,
          nextAccountNumber: 2,
          updatedAt: now,
          scopes: [],
        })
        .run();
      database
        .insert(accounts)
        .values({
          id: accountId,
          integrationId: id,
          number: 1,
          placeholder: newSecretPlaceholder(),
          identityKey: checked.key,
          name: checked.account,
          needsName: false,
          grantedScopes: [],
          encryptedAccessToken: secretCipher.encrypt(
            input.token,
            tokenIdentity(accountId, "access"),
          ),
          issuedAt: now,
          status: "connected",
          revision: 1,
          tokenGeneration: 1,
          updatedAt: now,
        })
        .run();
      return {};
    });
    oauthRuntime.publish();
    return ok(result);
  }
  #create(
    input: Extract<ConnectionActionInput, { action: "create" }>,
    session: string,
  ): Outcome {
    const { database, oauth, secretCipher } = this.deps;
    return database.transaction(() => {
      const now = new Date();
      database.delete(flows).where(lt(flows.expiresAt, now)).run();
      database
        .update(integrations)
        .set({ clientId: null, encryptedClientSecret: null, deletedAt: now })
        .where(
          and(
            isNotNull(integrations.connection),
            isNull(integrations.deletedAt),
            lt(integrations.updatedAt, new Date(now.getTime() - 60 * 60_000)),
            notInArray(
              integrations.id,
              database.select({ id: accounts.integrationId }).from(accounts),
            ),
            notInArray(
              integrations.id,
              database.select({ id: flows.integrationId }).from(flows),
            ),
          ),
        )
        .run();
      const access = supported(input.provider, input.access);
      const credential = oauthCredential(input.provider);
      const id = v7();
      const row = database
        .insert(integrations)
        .values({
          id,
          key: this.#nextKey(input.provider),
          connection: {
            provider: input.provider,
            ...(input.provider === "outlook"
              ? { secretExpires: input.secretExpires }
              : {}),
            requested: access,
            access,
          },
          description: "",
          activeConfiguration: credential.configuration,
          clientId: input.clientId,
          encryptedClientSecret: secretCipher.encrypt(
            input.clientSecret,
            clientIdentity(id),
          ),
          configurationVersion: 1,
          revision: 1,
          nextAccountNumber: 1,
          updatedAt: now,
          scopes: credential.scopes(access),
        })
        .returning()
        .get();
      const result = oauth.beginFlow(row, undefined, session);
      if (result.isErr())
        database.delete(integrations).where(eq(integrations.id, id)).run();
      return result;
    });
  }
}
