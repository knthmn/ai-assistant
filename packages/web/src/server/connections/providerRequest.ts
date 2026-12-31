import { setTimeout } from "node:timers/promises";
import { types } from "node:util";

import { eq } from "drizzle-orm";

import type { ApiService, Permission } from "@/definitions/connection.defn";
import type { Cradle } from "@/server/cradle";
import {
  oauthIntegrationTable as integrations,
  oauthAccountTable as accounts,
} from "@/server/database/oauth.schema";
import { OAuthProtocolError } from "@/server/oauth/oauthHttp";
import { tokenIdentity } from "@/server/oauth/store";

import {
  ClientError,
  maxAttachmentBytes,
  type ProviderRequest,
} from "./clients/contracts";
import type { Clients, RequestContext } from "./provider";
import { providers } from "./providers";

const labels = {
  read: "Read",
  write: "Change",
  send: "Send",
  fileRead: "Read files",
  fileWrite: "Change files",
};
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
  if (account.lastError === "admin_required")
    throw new ClientError(
      "Ask a Microsoft administrator to approve this app, then sign in again in Settings.",
    );
  if (account.lastError === "secret_expired")
    throw new ClientError("Replace the expired secret in Settings.");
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
  policy?: {
    beforeSend: () => void;
    deferRetry: (delay: number, status: number) => never;
  },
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
      url.hash ||
      url.hostname !==
        (input.upload
          ? check().provider.uploadHost
          : check().provider.hosts[service])
    )
      throw new ClientError("Invalid provider destination.");
    const abort =
      signal && input.signal
        ? AbortSignal.any([signal, input.signal])
        : (signal ?? input.signal);
    if (input.upload) {
      const range = input.headers?.["Content-Range"];
      if (
        service !== "mail" ||
        !permissions.includes("write") ||
        input.method !== "PUT" ||
        !range ||
        !(input.body instanceof Uint8Array)
      )
        throw new ClientError("Invalid upload request.");
      const { provider } = check();
      const response = await oauthHttp(url.href, {
        method: "PUT",
        headers: {
          "Content-Type": "application/octet-stream",
          "Content-Range": range,
        },
        body: input.body,
        timeoutMs: provider.timeoutMs?.mail ?? 120_000,
        ...(abort ? { signal: abort } : {}),
        beforeSend: check,
      });
      if (response.status < 200 || response.status >= 300)
        throw provider.failure(response, {
          ref,
          service,
          permissions,
          readable: false,
          method: input.method,
          url,
        });
      return new Response(JSON.stringify(response.body), {
        status: response.status,
      });
    }
    let rejected: number | undefined;
    let rejection: ClientError | undefined;
    let rechecked = false;
    let attempt = 0;
    let waited = 0;
    const changed = new ClientError(
      "Credential changed. Check the connection and retry.",
    );
    for (;;) {
      abort?.throwIfAborted();
      policy?.beforeSend();
      let ready: ReturnType<typeof check>;
      try {
        const initial = check();
        const refreshed = await oauthRuntime.prepareConnection(
          initial.row.id,
          initial.account.id,
          rejected,
        );
        ready = check();
        if (refreshed.isErr())
          throw new ClientError(
            "Could not refresh the credential. Try again later.",
          );
      } catch (error) {
        if (!rejection) throw error;
        if (!(error instanceof ClientError)) throw rejection;
        throw new ClientError(
          error.message,
          error.untrusted,
          rejection.status,
          rejection.providerCode,
        );
      }
      rejection = undefined;
      const { provider, account, encrypted } = ready;
      const token = secretCipher.decrypt(
        encrypted,
        tokenIdentity(account.id, "access"),
      );
      const timeoutMs = provider.timeoutMs?.[service];
      const response = await oauthHttp(url.href, {
        method: input.method,
        headers: {
          ...(input.binary ? { Accept: "*/*" } : {}),
          ...input.headers,
          Authorization: `Bearer ${token}`,
        },
        ...(input.body === undefined ? {} : { body: input.body }),
        ...(abort ? { signal: abort } : {}),
        ...(input.binary
          ? {
              binary: true,
              responseLimit: Math.min(
                input.binaryLimit ?? maxAttachmentBytes,
                maxAttachmentBytes,
              ),
            }
          : { responseLimit: 36 * 1024 * 1024 }),
        ...(timeoutMs === undefined ? {} : { timeoutMs }),
        beforeSend: () => {
          policy?.beforeSend();
          if (check().account.tokenGeneration !== account.tokenGeneration)
            throw changed;
        },
      }).catch((error: unknown) => {
        if (
          input.binary &&
          error instanceof OAuthProtocolError &&
          error.code === "invalid_response"
        )
          throw new ClientError(
            "Invalid attachment or file exceeds the 24 MiB download limit.",
          );
        if (error === changed && !rechecked) return null;
        throw error;
      });
      if (!response) {
        rechecked = true;
        continue;
      }
      if (response.status === 401) {
        if (service === "mail")
          rejection = new ClientError(
            provider.messages.rejected,
            undefined,
            response.status,
            provider.errorCode?.(response.body),
          );
        if (rejected !== undefined || provider.credential.type === "token") {
          if (
            authorize(deps, ref, service, []).account.tokenGeneration !==
            account.tokenGeneration
          )
            throw changed;
          oauthRuntime.expireConnection(account);
          throw rejection ?? new ClientError(provider.messages.rejected);
        }
        if (provider.retryRejectedWrites === false && input.method !== "GET") {
          await oauthRuntime.prepareConnection(
            account.integrationId,
            account.id,
            account.tokenGeneration,
          );
          check();
          throw new ClientError(
            `${provider.label} rejected the credential. Check the result before retrying.`,
          );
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
        if (delay !== undefined) policy?.deferRetry(delay, response.status);
        if (delay === undefined || waited + delay > maxWaitMs)
          throw provider.failure(response, context);
        attempt += 1;
        waited += delay;
        await setTimeout(delay, undefined, abort ? { signal: abort } : {});
        continue;
      }
      if (input.binary) {
        if (!types.isUint8Array(response.body))
          throw new ClientError(
            "Could not read the file. Check its format and try again.",
          );
        return new Response(new Uint8Array(response.body), {
          status: response.status,
        });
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
  const { provider, account } = authorize(deps, ref, service, permissions);
  const create = provider.clients[service];
  if (create === undefined)
    throw new ClientError(`${provider.label} has no ${service} tools.`);
  return create(providerRequest(deps, ref, service, permissions, signal), {
    name: account.name,
    personal: provider.personal?.(account.identityKey) ?? false,
  });
}
