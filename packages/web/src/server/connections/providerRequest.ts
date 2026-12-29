import { setTimeout } from "node:timers/promises";

import { eq } from "drizzle-orm";

import type { ApiService, Permission } from "@/definitions/connection.defn";
import type { Cradle } from "@/server/cradle";
import {
  oauthIntegrationTable as integrations,
  oauthAccountTable as accounts,
} from "@/server/database/oauth.schema";
import { tokenIdentity } from "@/server/oauth/store";

import { ClientError, type ProviderRequest } from "./clients/contracts";
import type { Clients, RequestContext } from "./provider";
import { providers } from "./providers";

const labels = { read: "Read", write: "Change", send: "Send" };
export function authorize(
  deps: Cradle,
  ref: string,
  service: ApiService,
  permissions: Permission[],
) {
  const pair = deps.database
    .select({ row: integrations, account: accounts })
    .from(integrations)
    .innerJoin(accounts, eq(accounts.integrationId, integrations.id))
    .where(eq(integrations.key, `connection:${ref}`))
    .get();
  if (!pair?.row.connection || pair.row.deletedAt)
    throw new ClientError("Connection not found. Use list_connections.");
  const { row, account } = pair;
  const provider = providers[pair.row.connection.provider];
  if (account.lastError === "client_rejected")
    throw new ClientError("Check the client ID and secret in Settings.");
  if (account.status !== "connected" || account.encryptedAccessToken === null)
    throw new ClientError(provider.messages.reconnect);
  if (provider.hosts[service] === undefined)
    throw new ClientError(`${provider.label} has no ${service} tools.`);
  for (const key of permissions) {
    if (!pair.row.connection.access[key])
      throw new ClientError(
        `${labels[key]} is off. The user can turn it on in Settings.`,
      );
    if (!provider.granted(account.grantedScopes, service, key))
      throw new ClientError(
        `Missing ${service} permission for ${labels[key]}. Sign in again in Settings.`,
      );
  }
  return { provider, row, account, encrypted: account.encryptedAccessToken };
}
const maxWaitMs = 60_000;
export function providerRequest(
  deps: Cradle,
  ref: string,
  service: ApiService,
  permissions: Permission[],
  signal?: AbortSignal,
): ProviderRequest {
  const check = () => authorize(deps, ref, service, permissions);
  const { oauthRuntime, oauthHttp, secretCipher } = deps;
  return async (input) => {
    const url = new URL(input.url);
    if (
      url.protocol !== "https:" ||
      url.username ||
      url.password ||
      url.port ||
      url.hostname !== check().provider.hosts[service]
    )
      throw new ClientError("Invalid provider destination.");
    const abort =
      signal && input.signal
        ? AbortSignal.any([signal, input.signal])
        : (signal ?? input.signal);
    let rejected: number | undefined;
    let rechecked = false;
    let attempt = 0;
    let waited = 0;
    const changed = new ClientError(
      "Credential changed. Check the connection and retry.",
    );
    for (;;) {
      abort?.throwIfAborted();
      const initial = check();
      const refreshed = await oauthRuntime.prepareConnection(
        initial.row.id,
        initial.account.id,
        rejected,
      );
      const { provider, account, encrypted } = check();
      if (refreshed.isErr())
        throw new ClientError(
          "Could not refresh the credential. Try again later.",
        );
      const token = secretCipher.decrypt(
        encrypted,
        tokenIdentity(account.id, "access"),
      );
      const timeoutMs = provider.timeoutMs?.[service];
      const response = await oauthHttp(url.href, {
        method: input.method,
        headers: { ...input.headers, Authorization: `Bearer ${token}` },
        ...(input.body === undefined ? {} : { body: input.body }),
        ...(abort ? { signal: abort } : {}),
        responseLimit: 36 * 1024 * 1024,
        ...(timeoutMs === undefined ? {} : { timeoutMs }),
        beforeSend: () => {
          if (check().account.tokenGeneration !== account.tokenGeneration)
            throw changed;
        },
      }).catch((error: unknown) => {
        if (error === changed && !rechecked) return null;
        throw error;
      });
      if (!response) {
        rechecked = true;
        continue;
      }
      if (response.status === 401) {
        if (rejected !== undefined || provider.credential.type === "token") {
          if (
            authorize(deps, ref, service, []).account.tokenGeneration !==
            account.tokenGeneration
          )
            throw changed;
          oauthRuntime.expireConnection(account);
          throw new ClientError(provider.messages.rejected);
        }
        rejected = account.tokenGeneration;
        continue;
      }
      if (response.status < 200 || response.status >= 300) {
        const context: RequestContext = {
          ref,
          service,
          permissions,
          readable:
            authorize(deps, ref, service, []).row.connection?.access.read ??
            false,
          method: input.method,
          url,
        };
        const delay = provider.retryDelay?.(response, context, attempt);
        if (delay === undefined || waited + delay > maxWaitMs)
          throw provider.failure(response, context);
        attempt += 1;
        waited += delay;
        await setTimeout(delay, undefined, abort ? { signal: abort } : {});
        continue;
      }
      return new Response(
        response.status === 204 ? null : JSON.stringify(response.body),
        { status: response.status, headers: response.headers },
      );
    }
  };
}
export function providerClient<Service extends ApiService>(
  deps: Cradle,
  ref: string,
  service: Service,
  permissions: Permission[],
  signal?: AbortSignal,
): Clients[Service] {
  const { provider } = authorize(deps, ref, service, permissions);
  const create = provider.clients[service];
  if (create === undefined)
    throw new ClientError(`${provider.label} has no ${service} tools.`);
  return create(providerRequest(deps, ref, service, permissions, signal));
}
