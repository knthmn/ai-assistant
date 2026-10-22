import { eq } from "drizzle-orm";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import {
  oauthAccountTable,
  oauthFlowTable,
  oauthIntegrationTable,
} from "@/server/database/oauth.schema";
import { oauthJsonResponse } from "@/server/oauth/fakeOAuthServer";
import { OAuthProtocolError } from "@/server/oauth/oauthHttp";
import {
  OAuthTestHttp,
  oauthConfiguration,
  readOAuthAccount,
  seedOAuthAccount,
  seedOAuthIntegration,
} from "@/server/oauth/oauthLifecycleTestUtils";
import { flowIdentity, tokenIdentity } from "@/server/oauth/store";
import { SecretDecryptionError } from "@/server/secrets/encryption";
import { useTestDependencies } from "@/server/testUtils";

const http = new OAuthTestHttp();

describe("OAuthRuntime", () => {
  const { getContainer, nukeAppState } = useTestDependencies({
    oauthHttp: http.http,
  });

  afterEach(() => {
    vi.useRealTimers();
    http.requests.length = 0;
    http.handler = () => {
      throw new Error("Unexpected OAuth request");
    };
    nukeAppState();
  });

  function seed(options: Parameters<typeof seedOAuthAccount>[2] = {}) {
    const cradle = getContainer().cradle;
    const integration = seedOAuthIntegration(cradle);
    const account = seedOAuthAccount(cradle, integration.id, options);
    cradle.oauthRuntime.publish();
    return { cradle, integration, account, ref: "oauth:mail/1" };
  }

  function tokenBody(overrides: Record<string, unknown> = {}) {
    return {
      access_token: "fresh-access-token",
      refresh_token: "rotated-refresh-token",
      expires_in: 3600,
      token_type: "Bearer",
      scope: "read",
      ...overrides,
    };
  }

  it("deduplicates concurrent refresh and rotates access and refresh tokens", async () => {
    const { cradle, account, ref } = seed();
    const response =
      Promise.withResolvers<ReturnType<typeof oauthJsonResponse>>();
    http.handler = () => response.promise;

    const first = cradle.oauthRuntime.ensure(ref, false);
    const second = cradle.oauthRuntime.ensure(ref, false);
    await Promise.resolve();
    expect(http.requests).toHaveLength(1);
    response.resolve(oauthJsonResponse(tokenBody()));
    const results = await Promise.all([first, second]);
    expect(results.every((result) => result.isOk())).toBe(true);

    const row = readOAuthAccount(cradle, account.id);
    expect(
      cradle.secretCipher.decrypt(
        row?.encryptedAccessToken as string,
        tokenIdentity(account.id, "access"),
      ),
    ).toBe("fresh-access-token");
    expect(
      cradle.secretCipher.decrypt(
        row?.encryptedRefreshToken as string,
        tokenIdentity(account.id, "refresh"),
      ),
    ).toBe("rotated-refresh-token");
    expect(
      cradle.secretRuntime.list().find((entry) => entry.key === ref)?.value,
    ).toBe("fresh-access-token");
  });

  it("retains the prior refresh token when the provider omits a replacement", async () => {
    const { cradle, account, ref } = seed({
      refreshToken: "original-refresh-token",
    });
    http.handler = () =>
      oauthJsonResponse(tokenBody({ refresh_token: undefined }));

    expect((await cradle.oauthRuntime.ensure(ref, false)).isOk()).toBe(true);
    const row = readOAuthAccount(cradle, account.id);
    expect(
      cradle.secretCipher.decrypt(
        row?.encryptedRefreshToken as string,
        tokenIdentity(account.id, "refresh"),
      ),
    ).toBe("original-refresh-token");
  });

  it("keeps temporary failures retryable but removes tokens after invalid_grant", async () => {
    const temporary = seed();
    http.handler = () => {
      throw new OAuthProtocolError("upstream_unavailable", "temporary failure");
    };
    expect(
      (
        await temporary.cradle.oauthRuntime.ensure(temporary.ref, false)
      )._unsafeUnwrapErr().type,
    ).toBe("OAUTH_UPSTREAM");
    expect(readOAuthAccount(temporary.cradle)?.status).toBe("connected");
    expect(
      readOAuthAccount(temporary.cradle)?.encryptedAccessToken,
    ).not.toBeNull();
    expect(readOAuthAccount(temporary.cradle)?.retryAt).toBeInstanceOf(Date);

    nukeAppState();
    const rejected = seed();
    http.handler = () => oauthJsonResponse({ error: "invalid_grant" }, 400);
    expect(
      (
        await rejected.cradle.oauthRuntime.ensure(rejected.ref, false)
      )._unsafeUnwrapErr().type,
    ).toBe("OAUTH_RECONNECT");
    expect(readOAuthAccount(rejected.cradle)).toMatchObject({
      status: "reconnect",
      encryptedAccessToken: null,
      encryptedRefreshToken: null,
    });
  });

  it("requires reconnect when an expired grant has no refresh token", async () => {
    const { cradle, ref } = seed({ refreshToken: null });

    expect(
      (await cradle.oauthRuntime.ensure(ref, false))._unsafeUnwrapErr().type,
    ).toBe("OAUTH_RECONNECT");
    expect(http.requests).toHaveLength(0);
    expect(readOAuthAccount(cradle)).toMatchObject({
      status: "reconnect",
      encryptedAccessToken: null,
    });
  });

  it("does not refresh a non-expiring token", async () => {
    const { cradle, ref } = seed({ expiresAt: null });

    expect((await cradle.oauthRuntime.ensure(ref, false)).isOk()).toBe(true);
    expect(http.requests).toHaveLength(0);
  });

  it("queues disconnect behind refresh and finishes with no local account or token", async () => {
    const { cradle, account, ref } = seed();
    const entered = Promise.withResolvers<true>();
    const release =
      Promise.withResolvers<ReturnType<typeof oauthJsonResponse>>();
    http.handler = () => {
      entered.resolve(true);
      return release.promise;
    };

    const refreshing = cradle.oauthRuntime.ensure(ref, false);
    await entered.promise;
    const disconnecting = cradle.oauth.disconnectAccount({
      id: account.id,
      revision: account.revision,
    });
    release.resolve(oauthJsonResponse(tokenBody()));

    expect((await refreshing).isOk()).toBe(true);
    expect((await disconnecting).isOk()).toBe(true);
    expect(readOAuthAccount(cradle, account.id)).toBeUndefined();
    expect(
      cradle.secretRuntime.list().find((entry) => entry.key === ref)?.value,
    ).toBeUndefined();
  });

  it("cannot restore credentials after a sensitive approval queued behind refresh", async () => {
    const { cradle, integration, account, ref } = seed();
    const entered = Promise.withResolvers<true>();
    const release =
      Promise.withResolvers<ReturnType<typeof oauthJsonResponse>>();
    http.handler = () => {
      entered.resolve(true);
      return release.promise;
    };
    const pending = oauthConfiguration({
      tokenEndpoint: "https://oauth.test/replacement-token",
    });
    cradle.database
      .update(oauthIntegrationTable)
      .set({
        pendingConfiguration: pending,
        revision: integration.revision + 1,
      })
      .where(eq(oauthIntegrationTable.id, integration.id))
      .run();

    const refreshing = cradle.oauthRuntime.ensure(ref, false);
    await entered.promise;
    const approving = cradle.oauth.approve({
      id: integration.id,
      revision: integration.revision + 1,
    });
    release.resolve(oauthJsonResponse(tokenBody()));

    expect((await refreshing).isOk()).toBe(true);
    expect((await approving).isOk()).toBe(true);
    expect(readOAuthAccount(cradle, account.id)).toMatchObject({
      status: "reconnect",
      encryptedAccessToken: null,
      encryptedRefreshToken: null,
    });
    expect(
      cradle.secretRuntime.list().find((entry) => entry.key === ref)?.value,
    ).toBeUndefined();
  });

  it("serializes secret rotation after refresh without losing the rotated grant", async () => {
    const configuration = oauthConfiguration({
      clientAuth: "client_secret_post",
    });
    const cradle = getContainer().cradle;
    const integration = seedOAuthIntegration(cradle, {
      configuration,
      clientSecret: "old-client-secret",
    });
    const account = seedOAuthAccount(cradle, integration.id);
    cradle.oauthRuntime.publish();
    const entered = Promise.withResolvers<true>();
    const release =
      Promise.withResolvers<ReturnType<typeof oauthJsonResponse>>();
    http.handler = () => {
      entered.resolve(true);
      return release.promise;
    };

    const refreshing = cradle.oauthRuntime.ensure("oauth:mail/1", false);
    await entered.promise;
    const rotating = cradle.oauth.setClient({
      id: integration.id,
      revision: integration.revision,
      clientId: "client-id",
      clientSecret: "new-client-secret",
    });
    release.resolve(oauthJsonResponse(tokenBody()));

    expect((await refreshing).isOk()).toBe(true);
    expect((await rotating).isOk()).toBe(true);
    const row = readOAuthAccount(cradle, account.id);
    expect(
      cradle.secretCipher.decrypt(
        row?.encryptedRefreshToken as string,
        tokenIdentity(account.id, "refresh"),
      ),
    ).toBe("rotated-refresh-token");
    expect(row?.status).toBe("connected");
  });

  it("cannot restore credentials after a client identity edit queued behind refresh", async () => {
    const { cradle, integration, account, ref } = seed();
    const entered = Promise.withResolvers<true>();
    const release =
      Promise.withResolvers<ReturnType<typeof oauthJsonResponse>>();
    http.handler = () => {
      entered.resolve(true);
      return release.promise;
    };

    const refreshing = cradle.oauthRuntime.ensure(ref, false);
    await entered.promise;
    const editing = cradle.oauth.setClient({
      id: integration.id,
      revision: integration.revision,
      clientId: "replacement-client-id",
    });
    release.resolve(oauthJsonResponse(tokenBody()));

    expect((await refreshing).isOk()).toBe(true);
    expect((await editing).isOk()).toBe(true);
    expect(readOAuthAccount(cradle, account.id)).toMatchObject({
      status: "reconnect",
      encryptedAccessToken: null,
      encryptedRefreshToken: null,
    });
  });

  it("rejects missing references and reveal without approval", async () => {
    const { cradle, ref } = seed();

    expect(
      (
        await cradle.oauthRuntime.ensure("oauth:mail/99", false)
      )._unsafeUnwrapErr().type,
    ).toBe("OAUTH_NOT_FOUND");
    expect(
      (await cradle.oauthRuntime.ensure(ref, true))._unsafeUnwrapErr().type,
    ).toBe("OAUTH_REVEAL_DENIED");
    expect(http.requests).toHaveLength(0);
  });

  it("backs off after a temporary failure and retries after the delay", async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: Date.now() });
    const { cradle, ref } = seed();
    http.handler = () => oauthJsonResponse({ error: "server_error" }, 503);

    expect(
      (await cradle.oauthRuntime.ensure(ref, false))._unsafeUnwrapErr().type,
    ).toBe("OAUTH_UPSTREAM");
    expect(readOAuthAccount(cradle)?.lastError).toBe("service_unavailable");
    expect(
      (await cradle.oauthRuntime.ensure(ref, false))._unsafeUnwrapErr().type,
    ).toBe("OAUTH_UPSTREAM");
    expect(http.requests).toHaveLength(1);

    vi.setSystemTime(Date.now() + 10_001);
    http.handler = () => oauthJsonResponse(tokenBody());
    expect((await cradle.oauthRuntime.ensure(ref, false)).isOk()).toBe(true);
    expect(http.requests).toHaveLength(2);
    expect(readOAuthAccount(cradle)).toMatchObject({
      lastError: null,
      retryAt: null,
    });
  });

  it("classifies rejected refresh requests", async () => {
    const cases = [
      {
        response: oauthJsonResponse({ error: "invalid_client" }, 401),
        type: "OAUTH_NOT_READY",
        lastError: "client_rejected",
        status: "connected",
      },
      {
        response: oauthJsonResponse({ error: "invalid_request" }, 400),
        type: "OAUTH_UPSTREAM",
        lastError: "request_rejected",
        status: "connected",
      },
      {
        response: oauthJsonResponse({ error: "invalid_grant" }, 400),
        type: "OAUTH_RECONNECT",
        lastError: "grant_rejected",
        status: "reconnect",
      },
    ];
    for (const expected of cases) {
      nukeAppState();
      const { cradle, ref } = seed();
      http.handler = () => expected.response;

      expect(
        (await cradle.oauthRuntime.ensure(ref, false))._unsafeUnwrapErr().type,
      ).toBe(expected.type);
      expect(readOAuthAccount(cradle)).toMatchObject({
        lastError: expected.lastError,
        status: expected.status,
      });
      if (expected.status === "connected")
        expect(readOAuthAccount(cradle)?.retryAt).toBeInstanceOf(Date);
    }
  });

  it("keeps a token without a refresh token usable until it expires", async () => {
    const { cradle, ref } = seed({
      refreshToken: null,
      expiresAt: new Date(Date.now() + 30_000),
    });

    expect((await cradle.oauthRuntime.ensure(ref, false)).isOk()).toBe(true);
    expect(http.requests).toHaveLength(0);
    expect(readOAuthAccount(cradle)?.status).toBe("connected");
  });

  it("records an expired grant without a refresh token as token_expired", async () => {
    const { cradle, ref } = seed({ refreshToken: null });

    await cradle.oauthRuntime.ensure(ref, false);
    expect(readOAuthAccount(cradle)?.lastError).toBe("token_expired");
  });

  it("sends no scope on refresh and keeps granted scopes when the response has none", async () => {
    const { cradle, account, ref } = seed({ scopes: ["read", "write"] });
    http.handler = () => oauthJsonResponse(tokenBody({ scope: undefined }));

    expect((await cradle.oauthRuntime.ensure(ref, false)).isOk()).toBe(true);
    expect(http.requests).toHaveLength(1);
    expect(http.requests[0]?.body).not.toHaveProperty("scope");
    expect(readOAuthAccount(cradle, account.id)?.grantedScopes).toEqual([
      "read",
      "write",
    ]);
  });

  it("keeps a valid token working after the client secret is cleared", async () => {
    const cradle = getContainer().cradle;
    const integration = seedOAuthIntegration(cradle, {
      configuration: oauthConfiguration({ clientAuth: "client_secret_post" }),
      clientSecret: "client-secret",
    });
    seedOAuthAccount(cradle, integration.id, {
      expiresAt: new Date(Date.now() + 3_600_000),
      issuedAt: new Date(),
    });
    seedOAuthAccount(cradle, integration.id, {
      id: "account-2",
      number: 2,
      identityKey: "other-subject",
    });
    cradle.oauthRuntime.publish();
    expect(
      (
        await cradle.oauth.clearClientSecret({
          id: integration.id,
          revision: integration.revision,
        })
      ).isOk(),
    ).toBe(true);

    expect(
      (await cradle.oauthRuntime.ensure("oauth:mail/1", false)).isOk(),
    ).toBe(true);
    expect(
      (
        await cradle.oauthRuntime.ensure("oauth:mail/2", false)
      )._unsafeUnwrapErr().type,
    ).toBe("OAUTH_NOT_READY");
    expect(http.requests).toHaveLength(0);
  });

  it("does not wait for the integration gate when no refresh is needed", async () => {
    const { cradle, integration, ref } = seed({
      expiresAt: new Date(Date.now() + 3_600_000),
      issuedAt: new Date(),
    });
    const release = Promise.withResolvers<undefined>();
    const holding = cradle.oauthRuntime.run(
      integration.id,
      () => release.promise,
    );

    expect((await cradle.oauthRuntime.ensure(ref, false)).isOk()).toBe(true);
    release.resolve(undefined);
    await holding;
  });

  it("denies reveal when it is disabled while a reveal refresh is in flight", async () => {
    const cradle = getContainer().cradle;
    const integration = seedOAuthIntegration(cradle, {
      configuration: oauthConfiguration({ allowReveal: true }),
    });
    seedOAuthAccount(cradle, integration.id);
    cradle.oauthRuntime.publish();
    const entered = Promise.withResolvers<true>();
    const release =
      Promise.withResolvers<ReturnType<typeof oauthJsonResponse>>();
    http.handler = () => {
      entered.resolve(true);
      return release.promise;
    };

    const revealing = cradle.oauthRuntime.ensure("oauth:mail/1", true);
    await entered.promise;
    cradle.database
      .update(oauthIntegrationTable)
      .set({
        activeConfiguration: oauthConfiguration({ allowReveal: false }),
      })
      .where(eq(oauthIntegrationTable.id, integration.id))
      .run();
    release.resolve(oauthJsonResponse(tokenBody()));

    expect((await revealing)._unsafeUnwrapErr().type).toBe(
      "OAUTH_REVEAL_DENIED",
    );
  });

  it.each([
    ["client secret", "client-secret-value"],
    ["refresh token", "refresh-token-value"],
    ["access token", "access-token-value"],
    ["flow verifier", "flow-verifier-value"],
  ])(
    "fails publish without the plaintext when the %s is corrupted",
    (kind, plaintext) => {
      const cradle = getContainer().cradle;
      const integration = seedOAuthIntegration(cradle, {
        configuration: oauthConfiguration({ clientAuth: "client_secret_post" }),
        clientSecret: "client-secret-value",
      });
      const account = seedOAuthAccount(cradle, integration.id, {
        accessToken: "access-token-value",
        refreshToken: "refresh-token-value",
      });
      cradle.database
        .insert(oauthFlowTable)
        .values({
          stateHash: "state-hash",
          sessionHash: "session-hash",
          integrationId: integration.id,
          accountId: null,
          configurationVersion: 1,
          scopes: ["read"],
          redirectUri: "https://test.local/oauth/callback",
          encryptedVerifier: cradle.secretCipher.encrypt(
            "flow-verifier-value",
            flowIdentity("state-hash"),
          ),
          nonce: null,
          expiresAt: new Date(Date.now() + 600_000),
        })
        .run();
      cradle.oauthRuntime.publish();
      const corrupt = (payload: string | null) => {
        const parts = (payload ?? "").split(".");
        const tag = Buffer.from(parts[3] ?? "", "base64");
        tag[0] = (tag[0] ?? 0) ^ 1;
        return [...parts.slice(0, 3), tag.toString("base64")].join(".");
      };
      if (kind === "client secret")
        cradle.database
          .update(oauthIntegrationTable)
          .set({
            encryptedClientSecret: corrupt(integration.encryptedClientSecret),
          })
          .where(eq(oauthIntegrationTable.id, integration.id))
          .run();
      else if (kind === "flow verifier")
        cradle.database
          .update(oauthFlowTable)
          .set({
            encryptedVerifier: corrupt(
              cradle.database.select().from(oauthFlowTable).get()
                ?.encryptedVerifier ?? null,
            ),
          })
          .where(eq(oauthFlowTable.stateHash, "state-hash"))
          .run();
      else
        cradle.database
          .update(oauthAccountTable)
          .set(
            kind === "access token"
              ? { encryptedAccessToken: corrupt(account.encryptedAccessToken) }
              : {
                  encryptedRefreshToken: corrupt(account.encryptedRefreshToken),
                },
          )
          .where(eq(oauthAccountTable.id, account.id))
          .run();

      let thrown: unknown;
      try {
        cradle.oauthRuntime.publish();
      } catch (error) {
        thrown = error;
      }
      expect(thrown).toBeInstanceOf(SecretDecryptionError);
      expect(String((thrown as Error).stack)).not.toContain(plaintext);
      expect((thrown as Error).message).not.toContain(plaintext);
    },
  );
});
