import {
  createLocalJWKSet,
  jwtVerify,
  type JSONWebKeySet,
  type JWK,
  type JWTPayload,
} from "jose";

import type { OAuthConfiguration } from "@/definitions/oauth.defn";
import { OAuthProtocolError, type OAuthHttp } from "@/server/oauth/oauthHttp";
import { readOwnPath, type OAuthTokenSet } from "@/server/oauth/tokenExchange";

export type OAuthResolvedIdentity = {
  key: string | null;
  name: string | null;
};

function invalid(): never {
  throw new OAuthProtocolError(
    "identity_invalid",
    "The OAuth identity could not be verified.",
  );
}

function nameFrom(
  value: unknown,
  paths: readonly (readonly string[])[],
): string | null {
  for (const path of paths) {
    const valueAtPath = readOwnPath(value, path);
    if (
      (typeof valueAtPath === "string" || typeof valueAtPath === "number") &&
      String(valueAtPath).trim() !== ""
    ) {
      return String(valueAtPath).trim().slice(0, 200);
    }
  }
  return null;
}

function subjectFrom(value: unknown, path: readonly string[]): string {
  const raw = readOwnPath(value, path);
  const subject =
    typeof raw === "number" && Number.isSafeInteger(raw) ? String(raw) : raw;
  if (typeof subject !== "string" || subject === "" || subject.length > 2_048) {
    invalid();
  }
  return subject;
}

function expandedIssuer(
  template: string,
  claims: readonly string[],
  payload: JWTPayload,
): string {
  let result = template;
  for (const claim of claims) {
    if (!Object.prototype.hasOwnProperty.call(payload, claim)) invalid();
    const value = payload[claim];
    if (
      !["string", "number", "boolean"].includes(typeof value) ||
      String(value).length === 0 ||
      String(value).length > 256 ||
      String(value) === "." ||
      String(value) === ".."
    ) {
      invalid();
    }
    result = result.replace(`{${claim}}`, encodeURIComponent(String(value)));
  }
  let parsed: URL;
  let templateUrl: URL;
  try {
    parsed = new URL(result);
    templateUrl = new URL(template.replace(/\{[^{}]+\}/gu, "placeholder"));
  } catch {
    invalid();
  }
  if (
    parsed.protocol !== templateUrl.protocol ||
    parsed.host !== templateUrl.host ||
    parsed.username !== "" ||
    parsed.password !== "" ||
    // bearer:disable javascript_lang_observable_timing
    parsed.hash !== "" ||
    parsed.search !== templateUrl.search
  ) {
    invalid();
  }
  return parsed.href.replace(/\/$/u, result.endsWith("/") ? "/" : "");
}

function validateAudience(payload: JWTPayload, clientId: string): void {
  const audiences = Array.isArray(payload.aud) ? payload.aud : [payload.aud];
  if (!audiences.includes(clientId)) invalid();
  if (
    (audiences.length > 1 || payload["azp"] !== undefined) &&
    payload["azp"] !== clientId
  ) {
    invalid();
  }
}

function jwks(value: unknown): JSONWebKeySet {
  if (
    typeof value !== "object" ||
    value === null ||
    !Array.isArray((value as { keys?: unknown }).keys) ||
    (value as { keys: unknown[] }).keys.length > 20
  ) {
    invalid();
  }
  return value as JSONWebKeySet;
}

export type ValidateIssuer = (
  payload: JWTPayload,
  key: JWK | undefined,
) => boolean;
type IdentityInput = {
  clientId: string;
  nonce?: string;
  validateIssuer?: ValidateIssuer | undefined;
};
async function resolveOidc(
  configuration: OAuthConfiguration & {
    identity: Extract<OAuthConfiguration["identity"], { type: "oidc" }>;
  },
  tokens: OAuthTokenSet,
  input: IdentityInput,
  http: OAuthHttp,
): Promise<OAuthResolvedIdentity> {
  if (tokens.idToken === null) invalid();
  const response = await http(configuration.identity.jwksUri, {
    method: "GET",
  });
  if (response.status < 200 || response.status >= 300) {
    throw new OAuthProtocolError(
      "upstream_rejected",
      "The OIDC key request was rejected.",
    );
  }
  try {
    const template = configuration.identity.issuerTemplateClaims.length > 0;
    const keys = jwks(response.body);
    const verified = await jwtVerify(tokens.idToken, createLocalJWKSet(keys), {
      algorithms: configuration.identity.algorithms,
      audience: input.clientId,
      ...(template ? {} : { issuer: configuration.identity.issuer }),
      clockTolerance: 60,
      maxTokenAge: 600,
    });
    validateAudience(verified.payload, input.clientId);
    if (input.nonce !== undefined && verified.payload["nonce"] !== input.nonce)
      invalid();
    if (
      typeof verified.payload.iat !== "number" ||
      typeof verified.payload.exp !== "number"
    )
      invalid();
    const issuer = template
      ? expandedIssuer(
          configuration.identity.issuer,
          configuration.identity.issuerTemplateClaims,
          verified.payload,
        )
      : configuration.identity.issuer;
    if (verified.payload.iss !== issuer) invalid();
    if (input.validateIssuer) {
      const { kid } = verified.protectedHeader;
      const matches = keys.keys.filter((key) => key.kid === kid);
      if (
        !kid ||
        matches.length !== 1 ||
        !input.validateIssuer(verified.payload, matches[0])
      )
        invalid();
    }
    const subject = subjectFrom(
      verified.payload,
      configuration.identity.subjectPath,
    );
    return {
      key: `${issuer}\0${subject}`,
      name: nameFrom(verified.payload, configuration.identity.namePaths),
    };
  } catch (error) {
    if (error instanceof OAuthProtocolError) throw error;
    invalid();
  }
}

async function resolveUserinfo(
  configuration: OAuthConfiguration & {
    identity: Extract<OAuthConfiguration["identity"], { type: "userinfo" }>;
  },
  tokens: OAuthTokenSet,
  http: OAuthHttp,
): Promise<OAuthResolvedIdentity> {
  const response = await http(configuration.identity.userinfoEndpoint, {
    method: "GET",
    headers: { Authorization: `Bearer ${tokens.accessToken}` },
  });
  if (response.status < 200 || response.status >= 300) {
    throw new OAuthProtocolError(
      "upstream_rejected",
      "The OAuth identity request was rejected.",
    );
  }
  const subject = subjectFrom(
    response.body,
    configuration.identity.subjectPath,
  );
  return {
    key: `${configuration.identity.userinfoEndpoint}\0${subject}`,
    name: nameFrom(response.body, configuration.identity.namePaths),
  };
}

export function resolveIdentity(
  configuration: OAuthConfiguration,
  tokens: OAuthTokenSet,
  input: IdentityInput,
  http: OAuthHttp,
): Promise<OAuthResolvedIdentity> {
  if (configuration.identity.type === "none") {
    return Promise.resolve({ key: null, name: null });
  }
  if (configuration.identity.type === "userinfo") {
    return resolveUserinfo(
      configuration as OAuthConfiguration & {
        identity: Extract<OAuthConfiguration["identity"], { type: "userinfo" }>;
      },
      tokens,
      http,
    );
  }
  return resolveOidc(
    configuration as OAuthConfiguration & {
      identity: Extract<OAuthConfiguration["identity"], { type: "oidc" }>;
    },
    tokens,
    input,
    http,
  );
}
