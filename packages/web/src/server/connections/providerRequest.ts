import { eq } from "drizzle-orm";

import type { ApiService, Permission } from "@/definitions/connection.defn";
import type { Cradle } from "@/server/cradle";
import {
  oauthIntegrationTable as integrations,
  oauthAccountTable as accounts,
} from "@/server/database/oauth.schema";
import { tokenIdentity } from "@/server/oauth/store";

import { ClientError, type ProviderRequest } from "./clients/contracts";
import { createGoogleCalendar } from "./clients/googleCalendar";
import { createGoogleMail } from "./clients/googleMail";
import { granted, googleHosts } from "./google";

const providers = {
  google: {
    granted,
    hosts: googleHosts,
    mail: createGoogleMail,
    calendar: createGoogleCalendar,
  },
};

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
    throw new ClientError("Sign in again in Settings.");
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
    let retry: number | undefined;
    let rechecked = false;
    const changed = new ClientError(
      "Credential changed. Check the connection and retry.",
    );
    for (;;) {
      abort?.throwIfAborted();
      const initial = check();
      const refreshed = await oauthRuntime.prepareConnection(
        initial.row.id,
        initial.account.id,
        retry,
      );
      const { account, encrypted } = check();
      if (refreshed.isErr())
        throw new ClientError(
          "Could not refresh the credential. Try again later.",
        );
      const token = secretCipher.decrypt(
        encrypted,
        tokenIdentity(account.id, "access"),
      );
      const response = await oauthHttp(url.href, {
        method: input.method,
        headers: { ...input.headers, Authorization: `Bearer ${token}` },
        ...(input.body === undefined ? {} : { body: input.body }),
        ...(abort ? { signal: abort } : {}),
        responseLimit: 36 * 1024 * 1024,
        ...(service === "mail" ? { timeoutMs: 120_000 } : {}),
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
        if (retry !== undefined) {
          oauthRuntime.expireConnection(account);
          throw new ClientError(
            "Credential rejected. Sign in again in Settings.",
          );
        }
        retry = account.tokenGeneration;
        continue;
      }
      if (response.status === 403)
        throw new ClientError(
          `Access denied. Check ${service} permissions and enabled APIs in Settings.`,
          response.status,
        );
      if (response.status === 404)
        throw new ClientError(
          "Not found. Check the IDs and connection.",
          response.status,
        );
      if (response.status === 412)
        throw new ClientError(
          "The event changed. Check the event before retrying.",
          response.status,
        );
      if (response.status === 429 || response.status >= 500)
        throw new ClientError(
          "Provider busy. Check the result before retrying later.",
          response.status,
        );
      if (response.status < 200 || response.status >= 300)
        throw new ClientError(
          "Request rejected. Check the inputs and account permissions.",
          response.status,
        );
      return new Response(
        response.status === 204 ? null : JSON.stringify(response.body),
        { status: response.status, headers: response.headers },
      );
    }
  };
}
