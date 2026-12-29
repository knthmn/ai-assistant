import type {
  ApiService,
  ConnectionAccess,
  Permission,
} from "@/definitions/connection.defn";
import { toolPermissions } from "@/definitions/connection.defn";
import { OAuthConfiguration } from "@/definitions/oauth.defn";

import { ClientError } from "./clients/contracts";
import { createGoogleCalendar } from "./clients/googleCalendar";
import { createGoogleMail } from "./clients/googleMail";
import type { Provider } from "./provider";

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
type GoogleService = (typeof services)[number];
function isGoogle(service: ApiService): service is GoogleService {
  return service in scopes;
}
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
  if (!isGoogle(service)) return false;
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
export const googleProvider: Provider = {
  label: "Google",
  permissions: toolPermissions,
  hosts: googleHosts,
  timeoutMs: { mail: 120_000 },
  clients: { mail: createGoogleMail, calendar: createGoogleCalendar },
  credential: {
    type: "oauth",
    configuration: googleConfiguration,
    scopes: requestPermissions,
    grantedKeys,
  },
  granted,
  messages: {
    reconnect: "Sign in again in Settings.",
    rejected: "Credential rejected. Sign in again in Settings.",
  },
  failure({ status }, { service }) {
    const failure = (message: string) =>
      new ClientError(message, undefined, status);
    if (status === 403)
      return failure(
        `Access denied. Check ${service} permissions and enabled APIs in Settings.`,
      );
    if (status === 404)
      return failure("Not found. Check the IDs and connection.");
    if (status === 412)
      return failure("The event changed. Check the event before retrying.");
    if (status === 429 || status >= 500)
      return failure("Provider busy. Check the result before retrying later.");
    return failure(
      "Request rejected. Check the inputs and account permissions.",
    );
  },
};
