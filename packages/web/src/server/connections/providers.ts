import {
  apiServices,
  type ConnectionDto,
  type ConnectionProvider,
} from "@/definitions/connection.defn";
import type {
  OAuthAccountRow,
  OAuthIntegrationRow,
} from "@/server/oauth/store";

import { googleProvider } from "./google";
import { notionProvider } from "./notion";
import type { OAuthCredential, Provider } from "./provider";

export const providers: Record<ConnectionProvider, Provider> = {
  google: googleProvider,
  notion: notionProvider,
};
export function oauthCredential(provider: ConnectionProvider): OAuthCredential {
  const { credential } = providers[provider];
  if (credential.type !== "oauth")
    throw new Error("Expected a provider with sign-in");
  return credential;
}
export function connectionDto(
  row: OAuthIntegrationRow,
  account: OAuthAccountRow,
): ConnectionDto {
  const info = row.connection;
  if (!info) throw new Error("Expected a connection");
  const { access } = info;
  const provider = providers[info.provider];
  return {
    id: row.id,
    revision: row.revision,
    ref: row.key.slice("connection:".length),
    provider: info.provider,
    name: row.description || account.name,
    account: account.name,
    access,
    status: account.lastError === "client_rejected" ? "client" : account.status,
    missing: apiServices.filter(
      (service) =>
        provider.hosts[service] !== undefined &&
        provider.permissions.some(
          (key) =>
            access[key] &&
            !provider.granted(account.grantedScopes, service, key),
        ),
    ),
    ...(provider.credential.type === "oauth"
      ? {
          clientId: row.clientId ?? "",
          granted: provider.credential.grantedKeys(account.grantedScopes),
        }
      : {}),
  };
}
