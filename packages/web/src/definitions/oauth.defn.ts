import * as z from "zod";

export const OAUTH_KEY_PATTERN = /^[a-z0-9][a-z0-9-]{0,63}$/;
export const OAUTH_MAX_SCOPES = 100;
export const OAUTH_MAX_API_HOSTS = 20;
export const OAUTH_MAX_MAP_ENTRIES = 20;
export const OAUTH_MAX_PATH_SEGMENTS = 12;
export const OAUTH_MAX_DECLARATION_BYTES = 64 * 1024;

const boundedString = z.string().min(1).max(2_048);
const boundedMap = z
  .record(z.string().min(1).max(128), z.string().max(2_048))
  .refine((value) => Object.keys(value).length <= OAUTH_MAX_MAP_ENTRIES, {
    error: `Must contain at most ${OAUTH_MAX_MAP_ENTRIES} entries`,
  });
const safePathSegment = z
  .string()
  .min(1)
  .max(128)
  .refine(
    (value) =>
      value !== "__proto__" && value !== "prototype" && value !== "constructor",
    { error: "Path contains a forbidden segment" },
  );
const responsePath = z
  .array(safePathSegment)
  .min(1)
  .max(OAUTH_MAX_PATH_SEGMENTS);
const optionalResponsePath = responsePath.nullable().default(null);

export const OAuthScopeNormalization = z.object({
  removePrefix: z.string().min(1).max(256).nullable().default(null),
  aliases: boundedMap.default({}),
  caseSensitive: z.boolean().default(true),
});
export type OAuthScopeNormalization = z.infer<typeof OAuthScopeNormalization>;

export const OAuthTokenResponse = z.object({
  accessTokenPath: responsePath.default(["access_token"]),
  refreshTokenPath: optionalResponsePath.default(["refresh_token"]),
  expiresInPath: optionalResponsePath.default(["expires_in"]),
  scopesPath: optionalResponsePath.default(["scope"]),
  tokenTypePath: optionalResponsePath.default(["token_type"]),
  idTokenPath: optionalResponsePath.default(["id_token"]),
  success: z
    .object({
      path: responsePath,
      equals: z.union([z.string().max(256), z.number(), z.boolean()]),
    })
    .nullable()
    .default(null),
});
export type OAuthTokenResponse = z.infer<typeof OAuthTokenResponse>;

export const OAuthLifetime = z.discriminatedUnion("mode", [
  z.object({ mode: z.literal("expires_in") }),
  z.object({
    mode: z.literal("fixed"),
    seconds: z.number().positive().max(315_576_000),
  }),
  z.object({ mode: z.literal("non_expiring") }),
]);
export type OAuthLifetime = z.infer<typeof OAuthLifetime>;

const identityPaths = {
  subjectPath: responsePath.default(["sub"]),
  namePaths: z.array(responsePath).max(10).default([]),
};

export const OAuthSigningAlgorithm = z.enum([
  "RS256",
  "RS384",
  "RS512",
  "PS256",
  "PS384",
  "PS512",
  "ES256",
  "ES384",
  "ES512",
  "EdDSA",
]);
export type OAuthSigningAlgorithm = z.infer<typeof OAuthSigningAlgorithm>;

export const OAuthIdentity = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("oidc"),
    jwksUri: boundedString,
    issuer: boundedString,
    issuerTemplateClaims: z.array(safePathSegment).max(5).default([]),
    algorithms: z.array(OAuthSigningAlgorithm).min(1).max(10),
    ...identityPaths,
  }),
  z.object({
    type: z.literal("userinfo"),
    userinfoEndpoint: boundedString,
    ...identityPaths,
  }),
  z.object({ type: z.literal("none") }),
]);
export type OAuthIdentity = z.infer<typeof OAuthIdentity>;

export const OAuthConfiguration = z.object({
  discoveryUrl: boundedString.nullable().default(null),
  authorizationEndpoint: boundedString,
  tokenEndpoint: boundedString,
  revocationEndpoint: boundedString.nullable().default(null),
  clientAuth: z
    .enum(["client_secret_post", "client_secret_basic", "none"])
    .default("client_secret_basic"),
  pkce: z.boolean().default(true),
  authorizationParams: boundedMap.default({}),
  codeParams: boundedMap.default({}),
  refreshParams: boundedMap.default({}),
  requestFormat: z.enum(["form", "json"]).default("form"),
  headers: boundedMap.default({}),
  scopeSeparator: z.enum(["space", "comma", "omit"]).default("space"),
  protocolScopes: z.array(z.string().min(1).max(256)).max(20).default([]),
  scopeResponseSeparator: z.enum(["space", "comma"]).default("space"),
  scopeNormalization: OAuthScopeNormalization.prefault({}),
  tokenResponse: OAuthTokenResponse.prefault({}),
  reconnectErrors: z.array(z.string().min(1).max(64)).max(20).default([]),
  lifetime: OAuthLifetime.default({ mode: "expires_in" }),
  identity: OAuthIdentity.default({ type: "none" }),
  apiHosts: z
    .array(z.string().min(1).max(253))
    .max(OAUTH_MAX_API_HOSTS)
    .default([]),
  allowReveal: z.boolean().default(false),
});
export type OAuthConfiguration = z.infer<typeof OAuthConfiguration>;

const OAuthIdentityInput = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("oidc"),
    jwksUri: boundedString.optional(),
    issuer: boundedString.optional(),
    issuerTemplateClaims: z.array(safePathSegment).max(5).default([]),
    algorithms: z
      .array(OAuthSigningAlgorithm)
      .min(1)
      .max(10)
      .default(["RS256"]),
    ...identityPaths,
  }),
  z.object({
    type: z.literal("userinfo"),
    userinfoEndpoint: boundedString.optional(),
    ...identityPaths,
  }),
  z.object({ type: z.literal("none") }),
]);

export const OAuthConfigurationInput = OAuthConfiguration.omit({
  authorizationEndpoint: true,
  tokenEndpoint: true,
  identity: true,
})
  .extend({
    authorizationEndpoint: boundedString.optional(),
    tokenEndpoint: boundedString.optional(),
    identity: OAuthIdentityInput.default({ type: "none" }),
  })
  .refine(
    (value) =>
      value.discoveryUrl !== null ||
      (value.authorizationEndpoint !== undefined &&
        value.tokenEndpoint !== undefined),
    { error: "Discovery or authorization and token endpoints are required" },
  );
export type OAuthConfigurationInput = z.infer<typeof OAuthConfigurationInput>;

export const OAuthDeclareInput = z
  .object({
    key: z.string().regex(OAUTH_KEY_PATTERN),
    description: z.string().trim().min(1).max(200),
    scopes: z.array(z.string().min(1).max(256)).max(OAUTH_MAX_SCOPES),
    configuration: OAuthConfigurationInput,
  })
  .refine(
    (value) =>
      new TextEncoder().encode(JSON.stringify(value)).byteLength <=
      OAUTH_MAX_DECLARATION_BYTES,
    { error: "OAuth declaration is too large" },
  );
export type OAuthDeclareInput = z.infer<typeof OAuthDeclareInput>;

export const oauthLastErrors = [
  "configuration_changed",
  "grant_rejected",
  "client_rejected",
  "secret_expired",
  "admin_required",
  "request_rejected",
  "service_unavailable",
  "token_expired",
] as const;
export const OAuthLastError = z.enum(oauthLastErrors);
export type OAuthLastError = z.infer<typeof OAuthLastError>;

export const OAuthAccountDto = z.object({
  id: z.string(),
  revision: z.int(),
  ref: z.string(),
  name: z.string(),
  needsName: z.boolean(),
  identityVerified: z.boolean(),
  grantedScopes: z.array(z.string()),
  missingScopes: z.array(z.string()),
  status: z.enum(["connected", "reconnect"]),
  lastError: OAuthLastError.nullable(),
  lastErrorAt: z.date().nullable(),
  expiresAt: z.date().nullable(),
});
export type OAuthAccountDto = z.infer<typeof OAuthAccountDto>;

export const OAuthIntegrationDto = z.object({
  id: z.string(),
  key: z.string(),
  description: z.string(),
  scopes: z.array(z.string()),
  activeConfiguration: OAuthConfiguration.nullable(),
  pendingConfiguration: OAuthConfiguration.nullable(),
  clientId: z.string().nullable(),
  clientSecretSet: z.boolean(),
  revision: z.int(),
  accounts: z.array(OAuthAccountDto),
});
export type OAuthIntegrationDto = z.infer<typeof OAuthIntegrationDto>;

export const OAuthListDto = z.object({
  redirectUri: z.string(),
  integrations: z.array(OAuthIntegrationDto),
});
export type OAuthListDto = z.infer<typeof OAuthListDto>;

export const OAuthRevisionInput = z.object({
  id: z.string().min(1),
  revision: z.int().min(1),
});
export type OAuthRevisionInput = z.infer<typeof OAuthRevisionInput>;

export const OAuthClientInput = OAuthRevisionInput.extend({
  clientId: z.string().trim().min(1).max(2_048),
  clientSecret: z.string().min(1).max(16_384).optional(),
});
export type OAuthClientInput = z.infer<typeof OAuthClientInput>;

export const OAuthConnectInput = z.object({
  integrationId: z.string().min(1),
  accountId: z.string().min(1).optional(),
});
export type OAuthConnectInput = z.infer<typeof OAuthConnectInput>;

export const OAuthCompleteInput = z.object({
  state: z.string().min(1).max(2_048),
  code: z.string().min(1).max(16_384).optional(),
  error: z.string().min(1).max(2_048).optional(),
});
export type OAuthCompleteInput = z.infer<typeof OAuthCompleteInput>;

export const OAuthRenameInput = z.object({
  id: z.string().min(1),
  revision: z.int().min(1),
  name: z.string().trim().min(1).max(200),
});
export type OAuthRenameInput = z.infer<typeof OAuthRenameInput>;

export const OAuthConnectOutput = z.object({ url: z.string() });
export type OAuthConnectOutput = z.infer<typeof OAuthConnectOutput>;

export const OAuthCompleteOutput = z.object({
  connection: z.boolean().optional(),
  integrationId: z.string(),
  accountId: z.string(),
  needsName: z.boolean(),
});
export type OAuthCompleteOutput = z.infer<typeof OAuthCompleteOutput>;

export const OAuthDisconnectOutput = z.object({
  revocationFailed: z.boolean(),
});
export type OAuthDisconnectOutput = z.infer<typeof OAuthDisconnectOutput>;

export const oauthErrorTypes = [
  "OAUTH_INVALID",
  "OAUTH_NOT_FOUND",
  "OAUTH_CHANGED",
  "OAUTH_NOT_READY",
  "OAUTH_SECRET_EXPIRED",
  "OAUTH_ADMIN_REQUIRED",
  "OAUTH_FLOW_INVALID",
  "OAUTH_RECONNECT",
  "OAUTH_REVEAL_DENIED",
  "OAUTH_UPSTREAM",
  "OAUTH_IDENTITY_MISMATCH",
  "OAUTH_DUPLICATE",
] as const;
export type OAuthError = {
  type: (typeof oauthErrorTypes)[number];
  data: { message: string };
};

export const OAUTH_CALLBACK_PATH = "/oauth/callback";

const nonCredentialFields = new Set<string>([
  "apiHosts",
  "allowReveal",
  "discoveryUrl",
  "reconnectErrors",
  "scopeNormalization",
  "scopeResponseSeparator",
]);

export function oauthConfigurationEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (
    typeof a !== "object" ||
    typeof b !== "object" ||
    a === null ||
    b === null ||
    Array.isArray(a) !== Array.isArray(b)
  ) {
    return false;
  }
  const aKeys = Object.keys(a);
  const bKeys = Object.keys(b);
  return (
    aKeys.length === bKeys.length &&
    aKeys.every(
      (key) =>
        Object.hasOwn(b, key) &&
        oauthConfigurationEqual(
          (a as Record<string, unknown>)[key],
          (b as Record<string, unknown>)[key],
        ),
    )
  );
}

export function changesOAuthCredentials(
  active: OAuthConfiguration,
  pending: OAuthConfiguration,
): boolean {
  return (
    Object.keys(OAuthConfiguration.shape) as (keyof OAuthConfiguration)[]
  ).some(
    (key) =>
      !nonCredentialFields.has(key) &&
      !oauthConfigurationEqual(active[key], pending[key]),
  );
}

export function changesOAuthIdentity(
  active: OAuthConfiguration,
  pending: OAuthConfiguration,
): boolean {
  return !oauthConfigurationEqual(active.identity, pending.identity);
}

export function oauthErrorValue(
  type: OAuthError["type"],
  message: string,
): OAuthError {
  return { type, data: { message } };
}

export function oauthReconnectError(): OAuthError {
  return {
    type: "OAUTH_RECONNECT",
    data: { message: "Reconnect this OAuth account in Settings." },
  };
}

export function oauthRevealDeniedError(): OAuthError {
  return {
    type: "OAUTH_REVEAL_DENIED",
    data: {
      message:
        "Reveal access is not approved for this integration. Ask for it and wait until the user approves it in Settings.",
    },
  };
}
