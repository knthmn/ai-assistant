import type {
  ApiService,
  ConnectionAccess,
  ConnectionDto,
  Permission,
} from "@/definitions/connection.defn";
import { toolPermissions } from "@/definitions/connection.defn";
import { OAuthConfiguration } from "@/definitions/oauth.defn";
import type {
  OAuthIntegrationRow,
  OAuthAccountRow,
} from "@/server/oauth/store";

export const googleHosts = {
  mail: "gmail.googleapis.com",
  calendar: "www.googleapis.com",
};
export const googleConfiguration = OAuthConfiguration.parse({
  authorizationEndpoint: "https://accounts.google.com/o/oauth2/v2/auth",
  tokenEndpoint: "https://oauth2.googleapis.com/token",
  revocationEndpoint: "https://oauth2.googleapis.com/revoke",
  authorizationParams: {
    access_type: "offline",
    prompt: "consent select_account",
  },
  clientAuth: "client_secret_post",
  identity: {
    type: "userinfo",
    userinfoEndpoint: "https://openidconnect.googleapis.com/v1/userinfo",
    namePaths: [["email"]],
  },
  protocolScopes: ["openid", "email"],
  apiHosts: Object.values(googleHosts),
});
const prefix = "https://www.googleapis.com/auth/";
const scopes = {
  mail: { read: "gmail.readonly", write: "gmail.modify", send: "gmail.send" },
  calendar: { read: "calendar.readonly", write: "calendar.events", send: null },
};
const services = ["mail", "calendar"] as const;
export function requestPermissions(access: ConnectionAccess) {
  return services.flatMap((service) =>
    toolPermissions.flatMap((key) => {
      const scope = scopes[service][key];
      return access[key] && scope !== null ? [prefix + scope] : [];
    }),
  );
}
export function granted(
  values: string[],
  service: ApiService,
  key: Permission,
) {
  const scope = scopes[service][key];
  return scope === null || values.includes(prefix + scope);
}
export function grantedKeys(values: string[]) {
  return toolPermissions.filter((key) =>
    services.some(
      (service) =>
        scopes[service][key] !== null && granted(values, service, key),
    ),
  );
}
export function connectionDto(
  row: OAuthIntegrationRow,
  account: OAuthAccountRow,
): ConnectionDto {
  const info = row.connection;
  if (!info) throw new Error("Expected a connection");
  const access = info.access;
  return {
    id: row.id,
    revision: row.revision,
    ref: row.key.slice("connection:".length),
    provider: info.provider,
    name: row.description || account.name,
    account: account.name,
    clientId: row.clientId ?? "",
    access,
    status: account.lastError === "client_rejected" ? "client" : account.status,
    missing: services.filter((service) =>
      toolPermissions.some(
        (key) => access[key] && !granted(account.grantedScopes, service, key),
      ),
    ),
    granted: grantedKeys(account.grantedScopes),
  };
}
