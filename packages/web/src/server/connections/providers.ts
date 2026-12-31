import {
  apiServices,
  filePermissions,
  mailPermissions,
  type ConnectionDto,
  type ConnectionProvider,
} from "@/definitions/connection.defn";
import type {
  OAuthAccountRow,
  OAuthIntegrationRow,
} from "@/server/oauth/store";

import { googleProvider } from "./google";
import { notionProvider } from "./notion";
import { outlookProvider } from "./outlook";
import type { OAuthCredential, Provider } from "./provider";

export const providers: Record<ConnectionProvider, Provider> = {
  google: googleProvider,
  notion: notionProvider,
  outlook: outlookProvider,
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
  const granted =
    provider.credential.type === "oauth"
      ? provider.credential.grantedKeys(account.grantedScopes)
      : [];
  const partial =
    info.provider === "outlook"
      ? granted.filter((key) =>
          apiServices.some(
            (service) =>
              provider.hosts[service] !== undefined &&
              !provider.granted(account.grantedScopes, service, key),
          ),
        )
      : [];
  return {
    id: row.id,
    revision: row.revision,
    ref: row.key.slice("connection:".length),
    provider: info.provider,
    name: row.description || account.name,
    account: account.name,
    access,
    ...(provider.personal
      ? { personal: provider.personal(account.identityKey) }
      : {}),
    ...(info.secretExpires ? { secretExpires: info.secretExpires } : {}),
    status:
      account.lastError === "admin_required"
        ? "approval"
        : account.lastError === "secret_expired"
          ? "expired"
          : account.lastError === "client_rejected"
            ? "client"
            : account.status,
    ...(info.declined?.length ? { declined: info.declined } : {}),
    missing: apiServices.filter((service) => {
      if (provider.hosts[service] === undefined) return false;
      const keys =
        service === "drive" || service === "sheets"
          ? filePermissions
          : mailPermissions;
      return keys.some(
        (key) =>
          provider.permissions.includes(key) &&
          (access[key] || info.declined?.includes(key)) &&
          !provider.granted(account.grantedScopes, service, key),
      );
    }),
    ...(provider.credential.type === "oauth"
      ? {
          clientId: row.clientId ?? "",
          granted,
          ...(partial.length ? { partial } : {}),
        }
      : {}),
  };
}
