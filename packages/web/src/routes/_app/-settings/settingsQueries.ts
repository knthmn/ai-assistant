import { queryOptions } from "@tanstack/react-query";

import { secretDays, type ConnectionDto } from "@/definitions/connection.defn";
import type {
  OAuthAccountDto,
  OAuthIntegrationDto,
} from "@/definitions/oauth.defn";
import type { SecretDto } from "@/definitions/secret.defn";
import type { WatchListDto } from "@/definitions/watch.defn";
import type { WebhookDto } from "@/definitions/webhook.defn";
import { oauthQueryKey } from "@/lib/oauthQuery";
import { client } from "@/lib/orpc";

const freshness = {
  staleTime: 0,
  refetchOnMount: "always",
  refetchOnWindowFocus: "always",
} as const;
export const secretsQuery = queryOptions({
  queryKey: ["secrets"],
  queryFn: () => client.secret.list(),
  ...freshness,
});
export const servicesQuery = queryOptions({
  queryKey: oauthQueryKey,
  queryFn: () => client.oauth.list(),
  ...freshness,
});
export const webhooksQuery = queryOptions({
  queryKey: ["webhooks"],
  queryFn: () => client.webhook.list(),
  ...freshness,
});

export const watchesQuery = queryOptions({
  queryKey: ["watches"],
  queryFn: () => client.watch.list(),
  ...freshness,
});

export function needsValue(secret: SecretDto) {
  return !secret.valueSet && !secret.pending?.source;
}
export function needsSignature(webhook: WebhookDto) {
  return webhook.secretSource === "user" && !webhook.secretSet;
}
export function clientNeedsSecret({
  activeConfiguration: active,
  clientSecretSet,
}: OAuthIntegrationDto) {
  return active !== null && active.clientAuth !== "none" && !clientSecretSet;
}
export function accountNeedsAttention(account: OAuthAccountDto) {
  return (
    account.status === "reconnect" ||
    account.needsName ||
    account.missingScopes.length > 0 ||
    account.lastError === "client_rejected" ||
    account.lastError === "request_rejected"
  );
}
export function needsSetup(service: OAuthIntegrationDto) {
  return (
    service.clientId === null ||
    clientNeedsSecret(service) ||
    service.accounts.some(accountNeedsAttention)
  );
}

export const connectionsQuery = queryOptions({
  queryKey: [...oauthQueryKey, "connections"],
  queryFn: () => client.oauth.connections(),
  ...freshness,
});
export type ConnectionFix = "access" | "client" | "secret" | "token";
export function connectionFix(c: ConnectionDto): ConnectionFix | null {
  if (c.status === "client") return "client";
  if (c.status === "expired") return "secret";
  if (
    c.status === "approval" ||
    c.status === "reconnect" ||
    c.missing.length > 0
  )
    return c.provider === "notion" ? "token" : "access";
  const days = secretDays(c);
  return days !== null && days <= 30 ? "secret" : null;
}
export function connectionProblem(c: ConnectionDto) {
  return connectionFix(c) !== null;
}
export function pushNeedsSetup(
  connection: ConnectionDto,
  list: WatchListDto | undefined,
) {
  return (
    connection.access.read &&
    (connection.provider === "outlook"
      ? (list?.delayedOutlook?.includes(connection.id) ?? false)
      : list?.sources.find((source) => source.connectionId === connection.id)
          ?.push?.problem != null)
  );
}
