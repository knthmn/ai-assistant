import * as z from "zod";

import {
  mailPermissions,
  type ApiService,
  type ConnectionAccess,
  type Permission,
} from "@/definitions/connection.defn";
import { OAuthConfiguration } from "@/definitions/oauth.defn";
import { OAuthProtocolError, type OAuthHttp } from "@/server/oauth/oauthHttp";

import { ClientError } from "./clients/contracts";
import { outlookThrottle } from "./clients/outlookApi";
import { createOutlookCalendar } from "./clients/outlookCalendar";
import { createOutlookMail } from "./clients/outlookMail";
import type { Provider } from "./provider";

const login = "https://login.microsoftonline.com";
const endpoint = `${login}/common/oauth2/v2.0`;
const personalIssuer = `${login}/9188040d-6c67-4c5b-b112-36a304b66dad/v2.0`;
const host = "graph.microsoft.com";
const outlookConfiguration = OAuthConfiguration.parse({
  authorizationEndpoint: `${endpoint}/authorize`,
  tokenEndpoint: `${endpoint}/token`,
  authorizationParams: { prompt: "select_account" },
  clientAuth: "client_secret_post",
  identity: {
    type: "oidc",
    issuer: `${login}/{tid}/v2.0`,
    issuerTemplateClaims: ["tid"],
    jwksUri: `${login}/common/discovery/v2.0/keys`,
    algorithms: ["RS256"],
    subjectPath: ["oid"],
    namePaths: [["preferred_username"], ["email"]],
  },
  protocolScopes: ["openid", "offline_access", "profile", "email"],
  apiHosts: [host],
});

const scopes = {
  mail: { read: "Mail.Read", write: "Mail.ReadWrite", send: "Mail.Send" },
  calendar: {
    read: "Calendars.Read",
    write: "Calendars.ReadWrite",
    send: "Mail.Send",
  },
};
const services = ["mail", "calendar"] as const;
function requestPermissions(access: ConnectionAccess) {
  const requested = mailPermissions
    .filter((key) => access[key])
    .flatMap((key) => services.map((service) => scopes[service][key]));
  return [...new Set(requested)];
}
function granted(values: string[], service: ApiService, key: Permission) {
  if (
    (service !== "mail" && service !== "calendar") ||
    key === "fileRead" ||
    key === "fileWrite"
  )
    return false;
  const names = scopes[service];
  return values.some((value) => {
    const name = value
      .replace(/^https:\/\/graph\.microsoft\.com\//iu, "")
      .toLowerCase();
    return (
      name === names[key].toLowerCase() ||
      (key === "read" && name === names.write.toLowerCase())
    );
  });
}
const failure = z.object({ error_codes: z.array(z.number()) });
function tokenHttp(http: OAuthHttp): OAuthHttp {
  return async (url, init) => {
    const response = await http(url, init);
    if (response.status >= 400 && response.status < 500) {
      const codes = failure.safeParse(response.body).data?.error_codes;
      if (codes?.includes(7000222))
        throw new OAuthProtocolError(
          "secret_expired",
          "Replace the expired Outlook secret in Settings.",
        );
      if (codes?.includes(90094) || codes?.includes(900941))
        throw new OAuthProtocolError(
          "admin_required",
          "Ask an administrator to approve this Microsoft app.",
        );
    }
    return response;
  };
}
const graphError = z.object({
  error: z.object({
    code: z.string().regex(/^[a-zA-Z][a-zA-Z0-9_.-]{0,79}$/u),
  }),
});
function errorCode(body: unknown) {
  return graphError.safeParse(body).data?.error.code;
}

export const outlookProvider: Provider = {
  errorCode,
  label: "Outlook",
  permissions: mailPermissions,
  hosts: { mail: host, calendar: host },
  retryRejectedWrites: false,
  uploadHost: "outlook.office.com",
  timeoutMs: { mail: 120_000 },
  clients: { mail: createOutlookMail, calendar: createOutlookCalendar },
  credential: {
    type: "oauth",
    configuration: outlookConfiguration,
    tokenHttp,
    scopes: requestPermissions,
    grantedKeys: (values) =>
      mailPermissions.filter((key) =>
        services.some((service) => granted(values, service, key)),
      ),
    validateIssuer(payload, key) {
      const tid = z.guid().safeParse(payload["tid"]).data;
      if (!tid || !z.guid().safeParse(payload["oid"]).success) return false;
      const issuer = key && "issuer" in key ? key.issuer : null;
      return (
        typeof issuer === "string" &&
        issuer.replace("{tenantid}", tid) === payload.iss
      );
    },
  },
  personal: (identityKey) =>
    identityKey?.startsWith(`"${personalIssuer}\\u0000`) ?? false,
  granted,
  messages: {
    reconnect: "Sign in again in Settings.",
    rejected: "Outlook rejected the credential. Sign in again in Settings.",
  },
  failure({ status, headers, body }, { service }) {
    const error = (message: string) =>
      new ClientError(message, undefined, status, errorCode(body));
    if (status === 429)
      return error(outlookThrottle([headers.get("retry-after")]).message);
    if (status === 403)
      return error(
        `Access denied. Check ${service} permissions or ask your Microsoft administrator.`,
      );
    if (status === 404)
      return error("Not found. Check the IDs and connection.");
    if (status === 412 || status === 409)
      return error("The item changed. Check it before retrying.");
    if (status >= 500 || status === 408)
      return error("The result is unknown. Check Outlook before trying again.");
    return error(
      "Outlook rejected the request. Check the inputs and permissions.",
    );
  },
};
