import type { LookupAddress } from "node:dns";
import type { LookupFunction } from "node:net";

import { Agent, Response } from "undici";
import { describe, expect, test, vi } from "vite-plus/test";

import {
  OAuthConfiguration,
  OAuthConfigurationInput,
} from "@/definitions/oauth.defn";
import { resolveConfiguration } from "@/server/oauth/declaration";
import {
  createFakeOAuthServer,
  FakeOAuthServer,
} from "@/server/oauth/fakeOAuthServer";
import { resolveIdentity } from "@/server/oauth/identity";
import { createOAuthHttp, OAuthProtocolError } from "@/server/oauth/oauthHttp";
import {
  exchangeCode,
  refreshTokens,
  requestScopes,
  revokeToken,
  type OAuthTokenSet,
} from "@/server/oauth/tokenExchange";

function input(overrides: Record<string, unknown> = {}) {
  return OAuthConfigurationInput.parse({
    authorizationEndpoint: "https://oauth.test/authorize",
    tokenEndpoint: "https://oauth.test/token",
    apiHosts: ["api.example.com"],
    ...overrides,
  });
}

function configuration(overrides: Record<string, unknown> = {}) {
  return OAuthConfiguration.parse({
    authorizationEndpoint: "https://oauth.test/authorize",
    tokenEndpoint: "https://oauth.test/token",
    ...overrides,
  });
}

function tokenSet(idToken: string | null = null): OAuthTokenSet {
  return {
    accessToken: "access-value",
    refreshToken: null,
    expiresAt: null,
    scopes: null,
    idToken,
  };
}

const client = { clientId: "client", clientSecret: "secret" };
const noRequest = () => Promise.reject(new Error("unexpected request"));

describe("OAuth declaration", () => {
  test("fills concrete endpoints and OIDC metadata from discovery", async () => {
    const server = new FakeOAuthServer("https://oauth.test");
    server.discovery();
    const resolved = await resolveConfiguration(
      OAuthConfigurationInput.parse({
        discoveryUrl: "https://oauth.test/.well-known/openid-configuration",
        identity: { type: "oidc", algorithms: ["RS256"] },
        apiHosts: ["API.Example.COM", "*.example.com"],
      }),
      server.http,
    );

    expect(resolved.authorizationEndpoint).toBe("https://oauth.test/authorize");
    expect(resolved.tokenEndpoint).toBe("https://oauth.test/token");
    expect(resolved.identity).toMatchObject({
      type: "oidc",
      issuer: "https://oauth.test",
      jwksUri: "https://oauth.test/jwks",
    });
    expect(resolved.apiHosts).toEqual(["*.example.com", "api.example.com"]);
  });

  test("accepts the base declaration", async () => {
    await expect(
      resolveConfiguration(input(), noRequest),
    ).resolves.toMatchObject({ tokenEndpoint: "https://oauth.test/token" });
  });

  test.each([
    ["Authorization header", { headers: { authorization: "Bearer x" } }],
    ["Host header", { headers: { Host: "evil.example" } }],
    ["Cookie header", { headers: { CoOkIe: "a=b" } }],
    ["state parameter", { authorizationParams: { state: "fixed" } }],
    [
      "redirect_uri parameter",
      { authorizationParams: { redirect_uri: "https://evil.example" } },
    ],
    ["code parameter", { codeParams: { code: "override" } }],
    ["refresh_token parameter", { refreshParams: { refresh_token: "x" } }],
    [
      "plain HTTP authorization endpoint",
      { authorizationEndpoint: "http://oauth.test/authorize" },
    ],
    [
      "endpoint credentials",
      { tokenEndpoint: "https://user:password@oauth.test/token" },
    ],
    ["endpoint fragment", { tokenEndpoint: "https://oauth.test/token#part" }],
    [
      "empty endpoint fragment",
      { revocationEndpoint: "https://oauth.test/revoke#" },
    ],
    ["public suffix wildcard", { apiHosts: ["*.co.uk"] }],
    ["top-level wildcard", { apiHosts: ["*.com"] }],
    ["reconnect error with a newline", { reconnectErrors: ["revoked\n"] }],
    ["reconnect error with a quote", { reconnectErrors: ['bad"code'] }],
    ["public client without PKCE", { clientAuth: "none", pkce: false }],
    [
      "issuer template placeholder in the host",
      {
        identity: {
          type: "oidc",
          jwksUri: "https://oauth.test/jwks",
          issuer: "https://{tenant}/v2",
          issuerTemplateClaims: ["tenant"],
        },
      },
    ],
  ])("rejects %s", async (_name, overrides) => {
    await expect(
      resolveConfiguration(input(overrides), noRequest),
    ).rejects.toMatchObject({ code: "invalid_configuration" });
  });
});

test("keeps declared reconnect errors once in sorted order", async () => {
  await expect(
    resolveConfiguration(
      input({
        reconnectErrors: [
          "token_revoked",
          "invalid_refresh_token",
          "token_revoked",
        ],
      }),
      noRequest,
    ),
  ).resolves.toMatchObject({
    reconnectErrors: ["invalid_refresh_token", "token_revoked"],
  });
});

describe("OAuth scopes", () => {
  test("joins requested and protocol scopes once in a stable order", () => {
    expect(
      requestScopes(configuration({ protocolScopes: ["openid", "read"] }), [
        "read",
        "write",
        "read",
      ]),
    ).toBe("read write openid");
    expect(
      requestScopes(
        configuration({
          scopeSeparator: "comma",
          protocolScopes: ["offline_access"],
        }),
        ["read"],
      ),
    ).toBe("read,offline_access");
  });

  test("returns undefined when the parameter is omitted or empty", () => {
    expect(requestScopes(configuration(), [])).toBeUndefined();
    expect(
      requestScopes(
        configuration({ scopeSeparator: "omit", protocolScopes: ["openid"] }),
        ["read"],
      ),
    ).toBeUndefined();
  });
});

describe("OAuth token requests", () => {
  test("exchanges a code with Basic authentication and mapped response fields", async () => {
    const server = new FakeOAuthServer("https://oauth.test");
    server.token({
      result: {
        access: "access-value",
        refresh: "refresh-value",
        lifetime: 300,
        scopes: "read,WRITE,openid",
        kind: "bearer",
      },
      ok: true,
    });
    const config = configuration({
      codeParams: { audience: "mail" },
      scopeResponseSeparator: "comma",
      protocolScopes: ["openid"],
      scopeNormalization: {
        removePrefix: null,
        aliases: { WRITE: "write" },
        caseSensitive: true,
      },
      tokenResponse: {
        accessTokenPath: ["result", "access"],
        refreshTokenPath: ["result", "refresh"],
        expiresInPath: ["result", "lifetime"],
        scopesPath: ["result", "scopes"],
        tokenTypePath: ["result", "kind"],
        idTokenPath: null,
        success: { path: ["ok"], equals: true },
      },
    });

    const before = Date.now();
    const tokens = await exchangeCode(
      config,
      client,
      {
        code: "code-value",
        redirectUri: "https://app.test/oauth/callback",
        verifier: "verifier",
      },
      server.http,
    );

    expect(tokens).toMatchObject({
      accessToken: "access-value",
      refreshToken: "refresh-value",
      scopes: ["read", "WRITE", "openid"],
    });
    expect(tokens.expiresAt?.getTime()).toBeGreaterThanOrEqual(
      before + 300_000,
    );
    expect(tokens.expiresAt?.getTime()).toBeLessThanOrEqual(
      Date.now() + 300_000,
    );
    expect(server.requests[0]?.body).toEqual({
      audience: "mail",
      code: "code-value",
      code_verifier: "verifier",
      grant_type: "authorization_code",
      redirect_uri: "https://app.test/oauth/callback",
    });
    expect(server.requests[0]?.init.headers?.["Authorization"]).toMatch(
      /^Basic /u,
    );
  });

  test("uses JSON body authentication and sends no scope on refresh", async () => {
    const server = new FakeOAuthServer("https://oauth.test");
    server.token({ access_token: "access-value", expires_in: 60 });
    await refreshTokens(
      configuration({
        clientAuth: "client_secret_post",
        requestFormat: "json",
        refreshParams: { resource: "mail" },
        protocolScopes: ["openid"],
      }),
      client,
      { refreshToken: "refresh-value" },
      server.http,
    );
    expect(server.requests[0]?.body).toEqual({
      client_id: "client",
      client_secret: "secret",
      grant_type: "refresh_token",
      refresh_token: "refresh-value",
      resource: "mail",
    });
  });

  test("distinguishes an explicitly empty scope response", async () => {
    const server = new FakeOAuthServer("https://oauth.test");
    server.token({ access_token: "access-value", scope: "" });
    await expect(
      exchangeCode(
        configuration({ lifetime: { mode: "fixed", seconds: 300 } }),
        client,
        { code: "code-value", redirectUri: "https://app.test/oauth/callback" },
        server.http,
      ),
    ).resolves.toMatchObject({ scopes: [] });
  });

  const envelope = {
    tokenResponse: { success: { path: ["ok"], equals: true } },
  };

  test.each([
    [
      "invalid_grant",
      400,
      { error: "invalid_grant" },
      {},
      "reconnect_required",
    ],
    [
      "login_required",
      400,
      { error: "login_required" },
      {},
      "reconnect_required",
    ],
    [
      "interaction_required",
      400,
      { error: "interaction_required" },
      {},
      "reconnect_required",
    ],
    [
      "consent_required",
      400,
      { error: "consent_required" },
      {},
      "reconnect_required",
    ],
    ["invalid_client", 400, { error: "invalid_client" }, {}, "client_rejected"],
    ["HTTP 401", 401, {}, {}, "client_rejected"],
    ["HTTP 429", 429, { error: "invalid_grant" }, {}, "upstream_unavailable"],
    ["HTTP 503", 503, {}, {}, "upstream_unavailable"],
    [
      "other rejection",
      400,
      { error: "invalid_request" },
      {},
      "upstream_rejected",
    ],
    [
      "2xx error without a token",
      200,
      { error: "invalid_grant" },
      {},
      "reconnect_required",
    ],
    [
      "2xx envelope with a standard code",
      200,
      { ok: false, error: "invalid_grant" },
      envelope,
      "reconnect_required",
    ],
    [
      "2xx envelope with an unknown code",
      200,
      { ok: false, error: "invalid_refresh_token" },
      envelope,
      "upstream_rejected",
    ],
    [
      "2xx envelope with a declared reconnect code",
      200,
      { ok: false, error: "invalid_refresh_token" },
      { ...envelope, reconnectErrors: ["invalid_refresh_token"] },
      "reconnect_required",
    ],
    [
      "2xx error with a declared reconnect code",
      200,
      { error: "token_revoked" },
      { reconnectErrors: ["token_revoked"] },
      "reconnect_required",
    ],
    [
      "rejection with a declared reconnect code",
      400,
      { error: "token_revoked" },
      { reconnectErrors: ["token_revoked"] },
      "reconnect_required",
    ],
  ])("classifies %s", async (_name, status, body, overrides, code) => {
    const server = new FakeOAuthServer("https://oauth.test");
    server.token(body, status);
    const error: unknown = await refreshTokens(
      configuration(overrides),
      client,
      { refreshToken: "refresh-value" },
      server.http,
    ).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(OAuthProtocolError);
    expect(error).toMatchObject({ code });
    expect((error as Error).message).not.toContain("invalid_");
  });

  test("revocation is optional and sends credentials only to the declared endpoint", async () => {
    const server = new FakeOAuthServer("https://oauth.test");
    await revokeToken(configuration(), client, { token: "token" }, server.http);
    expect(server.requests).toHaveLength(0);
    server.revocation();
    await revokeToken(
      configuration({ revocationEndpoint: "https://oauth.test/revoke" }),
      client,
      { token: "token" },
      server.http,
    );
    expect(server.requests[0]?.body).toEqual({ token: "token" });
  });
});

describe("OAuth identity", () => {
  const oidc = {
    type: "oidc",
    jwksUri: "https://oauth.test/jwks",
    issuer: "https://oauth.test",
    algorithms: ["RS256"],
    subjectPath: ["sub"],
    namePaths: [["name"]],
  };
  const templated = configuration({
    identity: {
      ...oidc,
      issuer: "https://login.example/{tenant}",
      issuerTemplateClaims: ["tenant"],
    },
  });

  async function verify(
    server: FakeOAuthServer,
    config: OAuthConfiguration,
    idToken: string,
    nonce?: string,
  ) {
    server.jwks();
    return resolveIdentity(
      config,
      tokenSet(idToken),
      { clientId: "client", ...(nonce === undefined ? {} : { nonce }) },
      server.http,
    );
  }

  test("keeps the same subject in two tenants apart", async () => {
    const server = await createFakeOAuthServer("https://oauth.test");
    const keys = await Promise.all(
      ["contoso", "fabrikam"].map(async (tenant) => {
        const idToken = await server.idToken(
          { sub: "account-1", tenant },
          { issuer: `https://login.example/${tenant}`, audience: "client" },
        );
        return (await verify(server, templated, idToken)).key;
      }),
    );

    expect(keys[0]).not.toBe(keys[1]);
  });

  test("validates OIDC signature, audience, nonce and issuer template", async () => {
    const server = await createFakeOAuthServer("https://oauth.test");
    const idToken = await server.idToken(
      { sub: "account-1", name: "Ada", tenant: "contoso" },
      {
        issuer: "https://login.example/contoso",
        audience: "client",
        nonce: "nonce",
      },
    );

    await expect(
      verify(server, templated, idToken, "wrong"),
    ).rejects.toMatchObject({ code: "identity_invalid" });
    await expect(verify(server, templated, idToken, "nonce")).resolves.toEqual({
      key: "https://login.example/contoso\u0000account-1",
      name: "Ada",
    });
  });

  test("accepts a multi-audience token whose authorized party is the client", async () => {
    const server = await createFakeOAuthServer("https://oauth.test");
    const idToken = await server.idToken(
      { sub: "account-1", azp: "client" },
      { audience: ["client", "other"] },
    );
    await expect(
      verify(server, configuration({ identity: oidc }), idToken),
    ).resolves.toEqual({
      key: "https://oauth.test\u0000account-1",
      name: null,
    });
  });

  test.each([
    ["a wrong audience", { sub: "a" }, { audience: "other" }],
    [
      "a multi-audience token without azp",
      { sub: "a" },
      { audience: ["client", "other"] },
    ],
    [
      "a multi-audience token with a wrong azp",
      { sub: "a", azp: "other" },
      { audience: ["client", "other"] },
    ],
    [
      "a wrong issuer",
      { sub: "a" },
      { audience: "client", issuer: "https://evil.test" },
    ],
    [
      "a missing iat",
      { sub: "a" },
      { audience: "client", omit: ["iat"] as const },
    ],
    [
      "a missing exp",
      { sub: "a" },
      { audience: "client", omit: ["exp"] as const },
    ],
  ])("rejects %s", async (_name, claims, options) => {
    const server = await createFakeOAuthServer("https://oauth.test");
    const idToken = await server.idToken(claims, options);
    await expect(
      verify(server, configuration({ identity: oidc }), idToken),
    ).rejects.toMatchObject({ code: "identity_invalid" });
  });

  test("rejects an issuer that differs from the expanded template", async () => {
    const server = await createFakeOAuthServer("https://oauth.test");
    const idToken = await server.idToken(
      { sub: "a", tenant: "contoso" },
      { issuer: "https://login.example/fabrikam", audience: "client" },
    );
    await expect(verify(server, templated, idToken)).rejects.toMatchObject({
      code: "identity_invalid",
    });
  });

  test("rejects a template claim that changes the issuer host", async () => {
    const server = await createFakeOAuthServer("https://oauth.test");
    const idToken = await server.idToken(
      { sub: "a", tenant: "evil.example" },
      { issuer: "https://evil.example/v2", audience: "client" },
    );
    const hostTemplate = configuration({
      identity: {
        ...oidc,
        issuer: "https://{tenant}/v2",
        issuerTemplateClaims: ["tenant"],
      },
    });
    await expect(verify(server, hostTemplate, idToken)).rejects.toMatchObject({
      code: "identity_invalid",
    });
  });

  test("rejects a token signed by a key outside the JWKS", async () => {
    const server = await createFakeOAuthServer("https://oauth.test");
    const other = await createFakeOAuthServer("https://oauth.test");
    const idToken = await other.idToken({ sub: "a" }, { audience: "client" });
    await expect(
      verify(server, configuration({ identity: oidc }), idToken),
    ).rejects.toMatchObject({ code: "identity_invalid" });
  });

  test.each([
    [42, { key: "https://oauth.test/userinfo\u000042", name: null }],
    [4.2, null],
    [Number.MAX_SAFE_INTEGER + 2, null],
    [true, null],
    ["", null],
    ["x".repeat(2_049), null],
  ])("maps the userinfo subject %s", async (id, expected) => {
    const server = new FakeOAuthServer("https://oauth.test");
    server.userinfo({ id });
    const result = resolveIdentity(
      configuration({
        identity: {
          type: "userinfo",
          userinfoEndpoint: "https://oauth.test/userinfo",
          subjectPath: ["id"],
        },
      }),
      tokenSet(),
      { clientId: "client" },
      server.http,
    );
    if (expected === null) {
      await expect(result).rejects.toMatchObject({ code: "identity_invalid" });
    } else {
      await expect(result).resolves.toEqual(expected);
    }
  });

  test("accepts a numeric OIDC subject", async () => {
    const server = await createFakeOAuthServer("https://oauth.test");
    server.jwks();
    const idToken = await server.idToken(
      { sub: "ignored", id: 7 },
      { audience: "client" },
    );
    await expect(
      resolveIdentity(
        configuration({ identity: { ...oidc, subjectPath: ["id"] } }),
        tokenSet(idToken),
        { clientId: "client" },
        server.http,
      ),
    ).resolves.toEqual({ key: "https://oauth.test\u00007", name: null });
  });

  test("uses an own-property path for userinfo identity", async () => {
    const server = new FakeOAuthServer("https://oauth.test");
    server.userinfo({ profile: { id: "42", email: "person@example.com" } });
    const config = configuration({
      identity: {
        type: "userinfo",
        userinfoEndpoint: "https://oauth.test/userinfo",
        subjectPath: ["profile", "id"],
        namePaths: [["profile", "email"]],
      },
    });
    await expect(
      resolveIdentity(config, tokenSet(), { clientId: "client" }, server.http),
    ).resolves.toEqual({
      key: "https://oauth.test/userinfo\u000042",
      name: "person@example.com",
    });
  });
});

describe("credential HTTP", () => {
  const PUBLIC = "93.184.215.14";

  function setup(
    overrides: Partial<Parameters<typeof createOAuthHttp>[0]> = {},
  ) {
    const resolve = vi.fn((host: string) =>
      Promise.resolve<LookupAddress[]>([
        { address: host === "app.example" ? "8.8.8.8" : PUBLIC, family: 4 },
      ]),
    );
    const request = vi.fn<
      NonNullable<Parameters<typeof createOAuthHttp>[0]["request"]>
    >(() =>
      Promise.resolve(
        new Response('{"ok":true}', {
          headers: { "content-type": "application/json" },
        }),
      ),
    );
    const lookups: LookupFunction[] = [];
    const http = createOAuthHttp({
      origin: "https://app.example",
      interfaceAddresses: () => [],
      resolve,
      request,
      createDispatcher: (pinned) => {
        lookups.push(pinned);
        return new Agent({ connect: { lookup: pinned } });
      },
      ...overrides,
    });
    return { http, resolve, request, lookups };
  }

  test("keeps attachment bytes intact and refuses redirects on uploads", async () => {
    const { http, request } = setup();
    const data = new Uint8Array([255, 0, 1]);
    request.mockResolvedValueOnce(new Response(data));
    const binary = await http("https://api.example/file", {
      method: "GET",
      binary: true,
    });
    expect(Array.from(binary.body as Uint8Array)).toEqual([...data]);
    request.mockResolvedValueOnce(
      Response.redirect("https://other.example/file", 307),
    );
    await expect(
      http("https://upload.example/file", { method: "PUT", body: data }),
    ).rejects.toThrow();
    expect(request).toHaveBeenCalledTimes(2);
  });
  test("propagates a final policy denial without sending a request", async () => {
    const { http, request } = setup();
    const denied = new Error("Access is off");
    await expect(
      http("https://api.example/data", {
        method: "GET",
        beforeSend: () => {
          throw denied;
        },
      }),
    ).rejects.toBe(denied);
    expect(request).not.toHaveBeenCalled();
  });
  test("pins the dispatcher lookup to the checked addresses", async () => {
    const addresses = [
      { address: PUBLIC, family: 4 },
      { address: "2606:2800:21f:cb07:6820:80da:af6b:8b2c", family: 6 },
    ];
    const { http, lookups } = setup({
      resolve: (host) =>
        Promise.resolve(
          host === "app.example"
            ? [{ address: "8.8.8.8", family: 4 }]
            : addresses,
        ),
    });
    await expect(
      http("https://oauth.example/token", { method: "POST" }),
    ).resolves.toMatchObject({ status: 200, body: { ok: true } });
    const callback = vi.fn();
    lookups[0]?.("rebound.example", { all: true }, callback);
    expect(callback).toHaveBeenCalledWith(null, addresses);
  });

  test("blocks private resolved addresses before requesting", async () => {
    const { http, request } = setup({
      resolve: (host) =>
        Promise.resolve([
          {
            address: host === "app.example" ? "8.8.8.8" : "127.0.0.1",
            family: 4,
          },
        ]),
    });
    await expect(
      http("https://oauth.example/token", { method: "POST" }),
    ).rejects.toMatchObject({ code: "blocked_destination" });
    expect(request).not.toHaveBeenCalled();
  });

  test("blocks a resolution that mixes public and private addresses", async () => {
    const { http, request } = setup({
      resolve: (host) =>
        Promise.resolve(
          host === "app.example"
            ? [{ address: "8.8.8.8", family: 4 }]
            : [
                { address: PUBLIC, family: 4 },
                { address: "10.0.0.5", family: 4 },
              ],
        ),
    });
    await expect(
      http("https://oauth.example/token", { method: "POST" }),
    ).rejects.toMatchObject({ code: "blocked_destination" });
    expect(request).not.toHaveBeenCalled();
  });

  test("blocks the app hostname before resolving it", async () => {
    const { http, request, resolve } = setup({
      resolve: vi
        .fn<(host: string) => Promise<LookupAddress[]>>()
        .mockResolvedValueOnce([{ address: "8.8.8.8", family: 4 }])
        .mockResolvedValue([{ address: PUBLIC, family: 4 }]),
    });
    await expect(
      http("https://APP.example./token", { method: "POST" }),
    ).rejects.toMatchObject({ code: "blocked_destination" });
    expect(request).not.toHaveBeenCalled();
    expect(resolve).not.toHaveBeenCalled();
  });

  test("blocks plain HTTP", async () => {
    const { http, request } = setup();
    await expect(
      http("http://oauth.example/token", { method: "POST" }),
    ).rejects.toMatchObject({ code: "blocked_destination" });
    expect(request).not.toHaveBeenCalled();
  });

  test("rejects a redirect", async () => {
    const { http } = setup({
      request: () =>
        Promise.resolve(
          new Response(null, {
            status: 302,
            headers: { location: "https://other.example/token" },
          }),
        ),
    });
    await expect(
      http("https://oauth.example/token", { method: "POST" }),
    ).rejects.toMatchObject({ code: "upstream_rejected" });
  });

  test("rejects an oversized body", async () => {
    const { http } = setup({
      request: () =>
        Promise.resolve(
          new Response(`"${"a".repeat(300 * 1024)}"`, {
            headers: { "content-type": "application/json" },
          }),
        ),
    });
    await expect(
      http("https://oauth.example/token", { method: "POST" }),
    ).rejects.toMatchObject({ code: "invalid_response" });
  });

  test("keeps an unparsable error body as an HTTP status", async () => {
    const { http } = setup({
      request: () =>
        Promise.resolve(
          new Response("<html>busy</html>", {
            status: 503,
            headers: { "content-type": "text/html" },
          }),
        ),
    });
    await expect(
      http("https://oauth.example/token", { method: "POST" }),
    ).resolves.toMatchObject({ status: 503, body: null });
  });

  test("reports a timeout as unavailable", async () => {
    const { http } = setup({
      timeoutMs: 10,
      request: () => new Promise<never>(() => undefined),
    });
    await expect(
      http("https://oauth.example/token", { method: "POST" }),
    ).rejects.toMatchObject({ code: "upstream_unavailable" });
  });
});
