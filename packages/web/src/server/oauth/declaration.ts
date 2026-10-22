import {
  OAuthConfiguration,
  type OAuthConfigurationInput,
  type OAuthIdentity,
} from "@/definitions/oauth.defn";
import { OAuthProtocolError, type OAuthHttp } from "@/server/oauth/oauthHttp";
import { hasControlCharacters } from "@/server/oauth/tokenExchange";
import { normalizeSecretHost } from "@/server/secrets/hosts";

const FORBIDDEN_HEADERS = new Set([
  "authorization",
  "connection",
  "content-length",
  "content-type",
  "cookie",
  "host",
  "proxy-authorization",
  "te",
  "trailer",
  "transfer-encoding",
  "upgrade",
]);
const FORBIDDEN_AUTHORIZATION_PARAMS = new Set([
  "client_id",
  "code_challenge",
  "code_challenge_method",
  "nonce",
  "redirect_uri",
  "response_type",
  "scope",
  "state",
]);
const FORBIDDEN_CODE_PARAMS = new Set([
  "client_id",
  "client_secret",
  "code",
  "code_verifier",
  "grant_type",
  "redirect_uri",
  "scope",
]);
const FORBIDDEN_REFRESH_PARAMS = new Set([
  "client_id",
  "client_secret",
  "grant_type",
  "refresh_token",
  "scope",
]);
const HEADER_NAME = /^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/;
const ERROR_CODE = /^[\x20-\x21\x23-\x5b\x5d-\x7e]+$/u;

function invalid(message: string): never {
  throw new OAuthProtocolError("invalid_configuration", message);
}

function record(value: unknown): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    invalid("The discovery document is invalid.");
  }
  return value as Record<string, unknown>;
}

function optionalString(value: unknown): string | undefined {
  return typeof value === "string" && value !== "" ? value : undefined;
}

function endpoint(value: string, label: string): string {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    invalid(`${label} must be a valid HTTPS URL.`);
  }
  if (
    url.protocol !== "https:" ||
    url.username !== "" ||
    url.password !== "" ||
    url.href.includes("#")
  ) {
    invalid(`${label} must be a valid HTTPS URL.`);
  }
  return url.href;
}

function validateMap(
  values: Record<string, string>,
  forbidden: ReadonlySet<string>,
  label: string,
): void {
  for (const [key, value] of Object.entries(values)) {
    if (forbidden.has(key.toLowerCase()) || hasControlCharacters(value)) {
      invalid(`${label} contains a forbidden field.`);
    }
  }
}

function validateHeaders(headers: Record<string, string>): void {
  for (const [name, value] of Object.entries(headers)) {
    if (
      !HEADER_NAME.test(name) ||
      FORBIDDEN_HEADERS.has(name.toLowerCase()) ||
      /[\r\n]/u.test(value)
    ) {
      invalid("OAuth headers contain a forbidden field.");
    }
  }
}

function reconnectErrors(values: readonly string[]): string[] {
  if (values.some((value) => !ERROR_CODE.test(value))) {
    invalid("OAuth reconnect errors contain an invalid code.");
  }
  return [...new Set(values)];
}

function normalizeHost(value: string): string {
  return normalizeSecretHost(value) ?? invalid("An OAuth API host is invalid.");
}

function validateIssuer(identity: OAuthIdentity): void {
  if (identity.type !== "oidc") return;
  const placeholders = [...identity.issuer.matchAll(/\{([^{}]+)\}/gu)].map(
    (match) => match[1] as string,
  );
  if (
    placeholders.length !== identity.issuerTemplateClaims.length ||
    placeholders.some(
      (claim, index) => claim !== identity.issuerTemplateClaims[index],
    )
  ) {
    invalid("The OIDC issuer template claims are invalid.");
  }
  const concrete = identity.issuer.replace(/\{[^{}]+\}/gu, "placeholder");
  endpoint(concrete, "The OIDC issuer");
  const url = new URL(concrete);
  const segments = identity.issuer.split("?")[0]?.split("/") ?? [];
  if (
    placeholders.length > 0 &&
    segments.some(
      (segment) => segment.includes("{") && !/^\{[^{}]+\}$/u.test(segment),
    )
  ) {
    invalid("OIDC issuer placeholders must occupy complete path segments.");
  }
  if (url.search !== "") invalid("The OIDC issuer cannot contain a query.");
  if (!/^https:\/\/[^/{}]+(?:\/|$)/u.test(identity.issuer)) {
    invalid("OIDC issuer placeholders must be in the path.");
  }
}

function discoveredIdentity(
  input: OAuthConfigurationInput,
  discovery: Record<string, unknown>,
): OAuthIdentity {
  if (input.identity.type === "none") return input.identity;
  if (input.identity.type === "userinfo") {
    const userinfoEndpoint =
      input.identity.userinfoEndpoint ??
      optionalString(discovery["userinfo_endpoint"]) ??
      invalid("Discovery did not provide the userinfo endpoint.");
    return { ...input.identity, userinfoEndpoint };
  }
  const jwksUri =
    input.identity.jwksUri ??
    optionalString(discovery["jwks_uri"]) ??
    invalid("Discovery did not provide the JWKS URI.");
  const issuer =
    input.identity.issuer ??
    optionalString(discovery["issuer"]) ??
    invalid("Discovery did not provide the OIDC issuer.");
  return { ...input.identity, jwksUri, issuer };
}

export async function resolveConfiguration(
  input: OAuthConfigurationInput,
  http: OAuthHttp,
): Promise<OAuthConfiguration> {
  let discovery: Record<string, unknown> = {};
  if (input.discoveryUrl !== null) {
    const response = await http(
      endpoint(input.discoveryUrl, "The discovery URL"),
      {
        method: "GET",
      },
    );
    if (response.status < 200 || response.status >= 300) {
      throw new OAuthProtocolError(
        "upstream_rejected",
        "The OAuth discovery request was rejected.",
      );
    }
    discovery = record(response.body);
  }
  const authorizationEndpoint =
    input.authorizationEndpoint ??
    optionalString(discovery["authorization_endpoint"]) ??
    invalid("Discovery did not provide the authorization endpoint.");
  const tokenEndpoint =
    input.tokenEndpoint ??
    optionalString(discovery["token_endpoint"]) ??
    invalid("Discovery did not provide the token endpoint.");
  const revocationEndpoint =
    input.revocationEndpoint ??
    optionalString(discovery["revocation_endpoint"]) ??
    null;
  const configuration = OAuthConfiguration.parse({
    ...input,
    authorizationEndpoint: endpoint(
      authorizationEndpoint,
      "The authorization endpoint",
    ),
    tokenEndpoint: endpoint(tokenEndpoint, "The token endpoint"),
    revocationEndpoint:
      revocationEndpoint === null
        ? null
        : endpoint(revocationEndpoint, "The revocation endpoint"),
    identity: discoveredIdentity(input, discovery),
    apiHosts: [...new Set(input.apiHosts.map(normalizeHost))].sort(),
    protocolScopes: [...new Set(input.protocolScopes)].sort(),
    reconnectErrors: reconnectErrors(input.reconnectErrors).sort(),
  });
  if (configuration.identity.type === "userinfo") {
    configuration.identity.userinfoEndpoint = endpoint(
      configuration.identity.userinfoEndpoint,
      "The userinfo endpoint",
    );
  } else if (configuration.identity.type === "oidc") {
    configuration.identity.jwksUri = endpoint(
      configuration.identity.jwksUri,
      "The JWKS URI",
    );
    validateIssuer(configuration.identity);
  }
  validateMap(
    configuration.authorizationParams,
    FORBIDDEN_AUTHORIZATION_PARAMS,
    "OAuth authorization parameters",
  );
  validateMap(
    configuration.codeParams,
    FORBIDDEN_CODE_PARAMS,
    "OAuth code parameters",
  );
  validateMap(
    configuration.refreshParams,
    FORBIDDEN_REFRESH_PARAMS,
    "OAuth refresh parameters",
  );
  validateHeaders(configuration.headers);
  if (configuration.clientAuth === "none" && !configuration.pkce) {
    invalid("Public OAuth clients require PKCE.");
  }
  const methods = discovery["token_endpoint_auth_methods_supported"];
  if (Array.isArray(methods) && !methods.includes(configuration.clientAuth)) {
    invalid("The OAuth client authentication method is not supported.");
  }
  const challenges = discovery["code_challenge_methods_supported"];
  if (
    configuration.pkce &&
    Array.isArray(challenges) &&
    !challenges.includes("S256")
  ) {
    invalid("The OAuth server does not advertise S256 PKCE support.");
  }
  return configuration;
}
