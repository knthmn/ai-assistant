import { eq } from "drizzle-orm";

import { OAuthConfiguration } from "@/definitions/oauth.defn";
import type { Cradle } from "@/server/cradle";
import {
  oauthAccountTable,
  oauthIntegrationTable,
} from "@/server/database/oauth.schema";
import {
  parseOAuthRequestBody,
  type RecordedOAuthRequest,
} from "@/server/oauth/fakeOAuthServer";
import type { OAuthHttp, OAuthHttpResponse } from "@/server/oauth/oauthHttp";
import { clientIdentity, tokenIdentity } from "@/server/oauth/store";
import { newSecretPlaceholder } from "@/server/secrets/SecretRuntime";

export class OAuthTestHttp {
  readonly requests: RecordedOAuthRequest[] = [];
  handler: (
    request: RecordedOAuthRequest,
  ) => Promise<OAuthHttpResponse> | OAuthHttpResponse = () => {
    throw new Error("Unexpected OAuth request");
  };
  readonly http: OAuthHttp = async (url, init) => {
    const request = { url, init, body: parseOAuthRequestBody(init) };
    this.requests.push(request);
    return this.handler(request);
  };
}

export function oauthConfiguration(
  overrides: Partial<OAuthConfiguration> = {},
): OAuthConfiguration {
  return OAuthConfiguration.parse({
    authorizationEndpoint: "https://oauth.test/authorize",
    tokenEndpoint: "https://oauth.test/token",
    clientAuth: "none",
    pkce: true,
    apiHosts: ["api.example.com"],
    lifetime: { mode: "expires_in" },
    identity: {
      type: "userinfo",
      userinfoEndpoint: "https://oauth.test/userinfo",
      subjectPath: ["sub"],
      namePaths: [["name"]],
    },
    ...overrides,
  });
}

export function seedOAuthIntegration(
  cradle: Cradle,
  options: {
    id?: string;
    key?: string;
    scopes?: string[];
    configuration?: OAuthConfiguration;
    clientId?: string;
    clientSecret?: string | null;
    revision?: number;
    configurationVersion?: number;
  } = {},
) {
  const id = options.id ?? "integration-1";
  const configuration = options.configuration ?? oauthConfiguration();
  return cradle.database
    .insert(oauthIntegrationTable)
    .values({
      id,
      key: options.key ?? "mail",
      description: "Mail integration",
      scopes: options.scopes ?? ["read"],
      activeConfiguration: configuration,
      pendingConfiguration: null,
      clientId: options.clientId ?? "client-id",
      encryptedClientSecret:
        options.clientSecret == null
          ? null
          : cradle.secretCipher.encrypt(
              options.clientSecret,
              clientIdentity(id),
            ),
      revision: options.revision ?? 1,
      configurationVersion: options.configurationVersion ?? 1,
      nextAccountNumber: 2,
      updatedAt: new Date(),
    })
    .returning()
    .get();
}

export function seedOAuthAccount(
  cradle: Cradle,
  integrationId: string,
  options: {
    id?: string;
    number?: number;
    identityKey?: string | null;
    name?: string;
    scopes?: string[];
    accessToken?: string | null;
    refreshToken?: string | null;
    expiresAt?: Date | null;
    issuedAt?: Date;
    status?: "connected" | "reconnect";
    revision?: number;
    tokenGeneration?: number;
  } = {},
) {
  const id = options.id ?? "account-1";
  const accessToken =
    options.accessToken === undefined ? "access-token" : options.accessToken;
  const refreshToken =
    options.refreshToken === undefined ? "refresh-token" : options.refreshToken;
  return cradle.database
    .insert(oauthAccountTable)
    .values({
      id,
      integrationId,
      number: options.number ?? 1,
      placeholder: newSecretPlaceholder(),
      identityKey:
        options.identityKey === undefined ? "subject" : options.identityKey,
      name: options.name ?? "Account",
      needsName: options.name === "",
      grantedScopes: options.scopes ?? ["read"],
      encryptedAccessToken:
        accessToken === null
          ? null
          : cradle.secretCipher.encrypt(
              accessToken,
              tokenIdentity(id, "access"),
            ),
      encryptedRefreshToken:
        refreshToken === null
          ? null
          : cradle.secretCipher.encrypt(
              refreshToken,
              tokenIdentity(id, "refresh"),
            ),
      expiresAt:
        options.expiresAt === undefined
          ? new Date(Date.now() - 1_000)
          : options.expiresAt,
      issuedAt: options.issuedAt ?? new Date(Date.now() - 3_600_000),
      status: options.status ?? "connected",
      lastError: null,
      lastErrorAt: null,
      retryAt: null,
      revision: options.revision ?? 1,
      tokenGeneration: options.tokenGeneration ?? 1,
      updatedAt: new Date(),
    })
    .returning()
    .get();
}

export function readOAuthAccount(cradle: Cradle, id = "account-1") {
  return cradle.database
    .select()
    .from(oauthAccountTable)
    .where(eq(oauthAccountTable.id, id))
    .get();
}
