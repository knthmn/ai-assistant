import type { OAuthConfiguration } from "@/definitions/oauth.defn";
import { SECRET_PLACEHOLDER_PREFIX } from "@/definitions/secret.defn";
import { OAuthProtocolError, type OAuthHttp } from "@/server/oauth/oauthHttp";

export type OAuthClient = {
  clientId: string;
  clientSecret?: string | null;
};

export type OAuthTokenSet = {
  accessToken: string;
  refreshToken: string | null;
  expiresAt: Date | null;
  scopes: string[] | null;
  idToken: string | null;
};

type Scalar = string | number | boolean;

const RECONNECT_ERRORS = new Set([
  "invalid_grant",
  "interaction_required",
  "consent_required",
  "login_required",
]);

export function readOwnPath(value: unknown, path: readonly string[]): unknown {
  let current = value;
  for (const segment of path) {
    if (
      typeof current !== "object" ||
      current === null ||
      !Object.prototype.hasOwnProperty.call(current, segment)
    )
      return undefined;
    current = (current as Record<string, unknown>)[segment];
  }
  return current;
}

function scalar(value: unknown): Scalar | undefined {
  return typeof value === "string" ||
    typeof value === "number" ||
    typeof value === "boolean"
    ? value
    : undefined;
}

export function hasControlCharacters(value: string): boolean {
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index);
    if (code <= 31 || code === 127) return true;
  }
  return false;
}

function safeToken(value: unknown, required: boolean): string | null {
  if (value === undefined || value === null || value === "") {
    if (!required) return null;
    throw new OAuthProtocolError(
      "invalid_response",
      "The OAuth server did not return an access token.",
    );
  }
  if (
    typeof value !== "string" ||
    value.length < 8 ||
    value.length > 32_768 ||
    hasControlCharacters(value) ||
    value.includes(SECRET_PLACEHOLDER_PREFIX)
  ) {
    throw new OAuthProtocolError(
      "invalid_response",
      "The OAuth server returned an invalid token.",
    );
  }
  return value;
}

function responseScopes(
  configuration: OAuthConfiguration,
  value: unknown,
): string[] | null {
  if (value === undefined || value === null) return null;
  let raw: string[];
  if (typeof value === "string") {
    raw = value.split(
      configuration.scopeResponseSeparator === "comma" ? "," : /\s+/u,
    );
  } else if (
    Array.isArray(value) &&
    value.every((entry): entry is string => typeof entry === "string")
  ) {
    raw = value;
  } else {
    throw new OAuthProtocolError(
      "invalid_response",
      "The OAuth server returned invalid scopes.",
    );
  }
  if (raw.length > 120) {
    throw new OAuthProtocolError(
      "invalid_response",
      "The OAuth server returned invalid scopes.",
    );
  }
  return [...new Set(raw.map((scope) => scope.trim()).filter(Boolean))];
}

function parameters(
  configuration: OAuthConfiguration,
  client: OAuthClient,
  values: Record<string, string>,
): { headers: Record<string, string>; body: string } {
  const headers = { ...configuration.headers };
  const bodyValues = { ...values };
  if (configuration.clientAuth === "none")
    bodyValues["client_id"] = client.clientId;
  else {
    if (client.clientSecret === undefined || client.clientSecret === null) {
      throw new OAuthProtocolError(
        "invalid_configuration",
        "The OAuth client secret is required.",
      );
    }
    if (configuration.clientAuth === "client_secret_post") {
      bodyValues["client_id"] = client.clientId;
      bodyValues["client_secret"] = client.clientSecret;
    } else {
      const credentials = `${encodeURIComponent(client.clientId)}:${encodeURIComponent(client.clientSecret)}`;
      headers["Authorization"] =
        `Basic ${Buffer.from(credentials).toString("base64")}`;
    }
  }
  if (configuration.requestFormat === "json") {
    headers["Content-Type"] = "application/json";
    return { headers, body: JSON.stringify(bodyValues) };
  }
  headers["Content-Type"] = "application/x-www-form-urlencoded";
  return { headers, body: new URLSearchParams(bodyValues).toString() };
}

export function requestScopes(
  configuration: OAuthConfiguration,
  scopes: readonly string[],
): string | undefined {
  if (configuration.scopeSeparator === "omit") return undefined;
  const combined = [...new Set([...scopes, ...configuration.protocolScopes])];
  if (combined.length === 0) return undefined;
  return combined.join(configuration.scopeSeparator === "comma" ? "," : " ");
}

function parseExpiry(
  configuration: OAuthConfiguration,
  body: unknown,
): Date | null {
  let seconds: number | null;
  if (configuration.lifetime.mode === "non_expiring") seconds = null;
  else if (configuration.lifetime.mode === "fixed") {
    seconds = configuration.lifetime.seconds;
  } else {
    const raw =
      configuration.tokenResponse.expiresInPath === null
        ? undefined
        : readOwnPath(body, configuration.tokenResponse.expiresInPath);
    seconds =
      typeof raw === "string" && raw.trim() !== ""
        ? Number(raw)
        : (raw as number);
    if (!Number.isFinite(seconds) || seconds <= 0 || seconds > 315_576_000) {
      throw new OAuthProtocolError(
        "invalid_response",
        "The OAuth server returned an invalid token lifetime.",
      );
    }
  }
  return seconds === null ? null : new Date(Date.now() + seconds * 1_000);
}

function rejected(
  configuration: OAuthConfiguration,
  error: unknown,
  status: number,
): never {
  const code = typeof error === "string" ? error : "";
  if (
    RECONNECT_ERRORS.has(code) ||
    configuration.reconnectErrors.includes(code)
  ) {
    throw new OAuthProtocolError(
      "reconnect_required",
      "The OAuth grant must be reconnected.",
    );
  }
  if (code === "invalid_client" || status === 401) {
    throw new OAuthProtocolError(
      "client_rejected",
      "The OAuth server rejected the client credentials.",
    );
  }
  throw new OAuthProtocolError(
    "upstream_rejected",
    "The OAuth server rejected the token request.",
  );
}

function parseTokens(
  configuration: OAuthConfiguration,
  status: number,
  body: unknown,
): OAuthTokenSet {
  if (status === 429 || status >= 500) {
    throw new OAuthProtocolError(
      "upstream_unavailable",
      "The OAuth server is temporarily unavailable.",
    );
  }
  const error = readOwnPath(body, ["error"]);
  if (status < 200 || status >= 300) rejected(configuration, error, status);
  const predicate = configuration.tokenResponse.success;
  if (
    predicate !== null &&
    scalar(readOwnPath(body, predicate.path)) !== predicate.equals
  ) {
    rejected(configuration, error, status);
  }
  const accessValue = readOwnPath(
    body,
    configuration.tokenResponse.accessTokenPath,
  );
  if (
    error !== undefined &&
    error !== null &&
    (accessValue === undefined || accessValue === null)
  )
    rejected(configuration, error, status);
  const accessToken = safeToken(accessValue, true);
  const refreshToken =
    configuration.tokenResponse.refreshTokenPath === null
      ? null
      : safeToken(
          readOwnPath(body, configuration.tokenResponse.refreshTokenPath),
          false,
        );
  const tokenTypeValue =
    configuration.tokenResponse.tokenTypePath === null
      ? "Bearer"
      : (readOwnPath(body, configuration.tokenResponse.tokenTypePath) ??
        "Bearer");
  if (
    typeof tokenTypeValue !== "string" ||
    tokenTypeValue.toLowerCase() !== "bearer"
  ) {
    throw new OAuthProtocolError(
      "invalid_response",
      "The OAuth server returned an unsupported token type.",
    );
  }
  const scopes =
    configuration.tokenResponse.scopesPath === null
      ? null
      : responseScopes(
          configuration,
          readOwnPath(body, configuration.tokenResponse.scopesPath),
        );
  const idToken =
    configuration.tokenResponse.idTokenPath === null
      ? null
      : safeToken(
          readOwnPath(body, configuration.tokenResponse.idTokenPath),
          false,
        );
  return {
    accessToken: accessToken as string,
    refreshToken,
    expiresAt: parseExpiry(configuration, body),
    scopes,
    idToken,
  };
}

async function tokenRequest(
  configuration: OAuthConfiguration,
  client: OAuthClient,
  values: Record<string, string>,
  http: OAuthHttp,
): Promise<OAuthTokenSet> {
  const request = parameters(configuration, client, values);
  const response = await http(configuration.tokenEndpoint, {
    method: "POST",
    headers: request.headers,
    body: request.body,
  });
  return parseTokens(configuration, response.status, response.body);
}

export function exchangeCode(
  configuration: OAuthConfiguration,
  client: OAuthClient,
  input: {
    code: string;
    redirectUri: string;
    verifier?: string;
  },
  http: OAuthHttp,
): Promise<OAuthTokenSet> {
  return tokenRequest(
    configuration,
    client,
    {
      ...configuration.codeParams,
      grant_type: "authorization_code",
      code: input.code,
      redirect_uri: input.redirectUri,
      ...(input.verifier === undefined
        ? {}
        : { code_verifier: input.verifier }),
    },
    http,
  );
}

export function refreshTokens(
  configuration: OAuthConfiguration,
  client: OAuthClient,
  input: { refreshToken: string },
  http: OAuthHttp,
): Promise<OAuthTokenSet> {
  return tokenRequest(
    configuration,
    client,
    {
      ...configuration.refreshParams,
      grant_type: "refresh_token",
      refresh_token: input.refreshToken,
    },
    http,
  );
}

export async function revokeToken(
  configuration: OAuthConfiguration,
  client: OAuthClient,
  input: { token: string },
  http: OAuthHttp,
): Promise<void> {
  if (configuration.revocationEndpoint === null) return;
  const request = parameters(configuration, client, { token: input.token });
  const response = await http(configuration.revocationEndpoint, {
    method: "POST",
    headers: request.headers,
    body: request.body,
  });
  if (response.status === 429 || response.status >= 500) {
    throw new OAuthProtocolError(
      "upstream_unavailable",
      "The OAuth server is temporarily unavailable.",
    );
  }
  if (response.status < 200 || response.status >= 300) {
    throw new OAuthProtocolError(
      "upstream_rejected",
      "The OAuth server rejected the revocation request.",
    );
  }
}
