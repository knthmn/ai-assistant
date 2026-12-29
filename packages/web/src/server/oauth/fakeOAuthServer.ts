import {
  exportJWK,
  generateKeyPair,
  SignJWT,
  type CryptoKey,
  type JWK,
} from "jose";

import type {
  OAuthHttp,
  OAuthHttpInit,
  OAuthHttpResponse,
} from "@/server/oauth/oauthHttp";

export type RecordedOAuthRequest = {
  url: string;
  init: OAuthHttpInit;
  body: Record<string, unknown>;
};

type FakeResponse = {
  status?: number;
  headers?: Record<string, string>;
  body?: unknown;
};

export class FakeOAuthServer {
  readonly requests: RecordedOAuthRequest[] = [];
  readonly http: OAuthHttp;
  readonly baseUrl: string;
  private readonly responses = new Map<string, FakeResponse[]>();

  constructor(
    baseUrl = "http://oauth.test",
    readonly privateKey?: CryptoKey,
    readonly publicJwk?: JWK,
  ) {
    this.baseUrl = baseUrl;
    this.http = (url, init) => {
      this.requests.push({ url, init, body: parseOAuthRequestBody(init) });
      const response = this.responses.get(new URL(url).pathname)?.shift();
      if (response === undefined) {
        return Promise.resolve(oauthJsonResponse({ error: "not_found" }, 404));
      }
      return Promise.resolve(
        oauthJsonResponse(
          response.body ?? null,
          response.status ?? 200,
          response.headers,
        ),
      );
    };
  }

  enqueue(pathname: string, response: FakeResponse): void {
    const queue = this.responses.get(pathname) ?? [];
    queue.push(response);
    this.responses.set(pathname, queue);
  }

  discovery(overrides: Record<string, unknown> = {}): void {
    this.enqueue("/.well-known/openid-configuration", {
      body: {
        authorization_endpoint: `${this.baseUrl}/authorize`,
        token_endpoint: `${this.baseUrl}/token`,
        revocation_endpoint: `${this.baseUrl}/revoke`,
        userinfo_endpoint: `${this.baseUrl}/userinfo`,
        issuer: this.baseUrl,
        jwks_uri: `${this.baseUrl}/jwks`,
        token_endpoint_auth_methods_supported: [
          "client_secret_basic",
          "client_secret_post",
          "none",
        ],
        code_challenge_methods_supported: ["S256"],
        ...overrides,
      },
    });
  }

  jwks(): void {
    this.enqueue("/jwks", {
      body: { keys: this.publicJwk === undefined ? [] : [this.publicJwk] },
    });
  }

  token(body: Record<string, unknown>, status = 200): void {
    this.enqueue("/token", { status, body });
  }

  userinfo(body: Record<string, unknown>, status = 200): void {
    this.enqueue("/userinfo", { status, body });
  }

  revocation(status = 200): void {
    this.enqueue("/revoke", { status, body: {} });
  }

  async idToken(
    claims: Record<string, unknown> & { sub: string },
    input: {
      issuer?: string;
      audience: string | string[];
      nonce?: string;
      omit?: readonly ("iat" | "exp")[];
    },
  ): Promise<string> {
    if (this.privateKey === undefined)
      throw new Error("Signing key unavailable");
    const now = Math.floor(Date.now() / 1_000);
    const jwt = new SignJWT({
      ...claims,
      ...(input.nonce === undefined ? {} : { nonce: input.nonce }),
    })
      .setProtectedHeader({ alg: "RS256", kid: "fake" })
      .setIssuer(input.issuer ?? this.baseUrl)
      .setAudience(input.audience);
    if (!input.omit?.includes("iat")) jwt.setIssuedAt(now);
    if (!input.omit?.includes("exp")) jwt.setExpirationTime(now + 300);
    return jwt.sign(this.privateKey);
  }
}

export function parseOAuthRequestBody(
  init: OAuthHttpInit,
): Record<string, unknown> {
  if (typeof init.body !== "string" || init.body === "") return {};
  const contentType = Object.entries(init.headers ?? {}).find(
    ([name]) => name.toLowerCase() === "content-type",
  )?.[1];
  return contentType === "application/json"
    ? (JSON.parse(init.body) as Record<string, unknown>)
    : Object.fromEntries(new URLSearchParams(init.body));
}

export function oauthJsonResponse(
  body: unknown,
  status = 200,
  headers: Record<string, string> = {},
): OAuthHttpResponse {
  return {
    status,
    headers: new Headers({ "content-type": "application/json", ...headers }),
    body,
  };
}

export async function createFakeOAuthServer(
  baseUrl?: string,
): Promise<FakeOAuthServer> {
  const pair = await generateKeyPair("RS256", { extractable: true });
  const publicJwk = await exportJWK(pair.publicKey);
  publicJwk.kid = "fake";
  publicJwk.alg = "RS256";
  publicJwk.use = "sig";
  return new FakeOAuthServer(baseUrl, pair.privateKey, publicJwk);
}
