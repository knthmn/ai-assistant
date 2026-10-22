import { call } from "@orpc/server";
import { err, ok } from "neverthrow";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import {
  OAuthConfiguration,
  type OAuthIntegrationDto,
} from "@/definitions/oauth.defn";
import type { Cradle } from "@/server/cradle";
import { oauthRouter } from "@/server/endpoints/oauth.router";
import { useTestDependencies } from "@/server/testUtils";

const configuration = OAuthConfiguration.parse({
  authorizationEndpoint: "https://identity.example/authorize",
  tokenEndpoint: "https://identity.example/token",
  apiHosts: ["api.example"],
});

const integration: OAuthIntegrationDto = {
  id: "integration-1",
  key: "example",
  description: "Example account",
  scopes: ["read"],
  activeConfiguration: configuration,
  pendingConfiguration: null,
  clientId: "client-id",
  clientSecretSet: true,
  revision: 3,
  accounts: [],
};

describe("oauthRouter", () => {
  const { getContainer, nukeAppState, signedInHeaders } = useTestDependencies();

  afterEach(() => {
    nukeAppState();
  });

  function setup(overrides: Record<string, unknown> = {}) {
    const oauth = {
      list: vi.fn(() => ({
        redirectUri: "https://assistant.example/oauth/callback",
        integrations: [integration],
      })),
      approve: vi.fn(() => ok(integration)),
      reject: vi.fn(() => ok(integration)),
      setClient: vi.fn(() => ok(integration)),
      clearClientSecret: vi.fn(() => ok(integration)),
      disableReveal: vi.fn(() => ok(integration)),
      startConnect: vi.fn((_input: unknown, _token: string) =>
        Promise.resolve(
          ok({ url: "https://identity.example/authorize?state=opaque" }),
        ),
      ),
      completeConnect: vi.fn((_input: unknown, _token: string) =>
        Promise.resolve(
          ok({
            integrationId: integration.id,
            accountId: "account-1",
            needsName: false,
            identityVerified: true,
          }),
        ),
      ),
      renameAccount: vi.fn(() =>
        ok({
          id: "account-1",
          revision: 2,
          ref: "oauth:example/1",
          name: "Work",
          needsName: false,
          identityVerified: true,
          grantedScopes: ["read"],
          missingScopes: [],
          status: "connected" as const,
          lastError: null,
          lastErrorAt: null,
          expiresAt: null,
        }),
      ),
      disconnectAccount: vi.fn(() =>
        Promise.resolve(ok({ revocationFailed: false })),
      ),
      removeIntegration: vi.fn(() =>
        Promise.resolve(ok({ revocationFailed: false })),
      ),
      ...overrides,
    };
    const cradle = { ...getContainer().cradle, oauth } as unknown as Cradle;
    const resHeaders = new Headers();
    return {
      oauth,
      options: {
        context: { headers: signedInHeaders(), cradle, resHeaders },
      },
      resHeaders,
    };
  }

  it("passes the authenticated session to connection operations", async () => {
    const { oauth, options } = setup();

    await call(
      oauthRouter.startConnect,
      { integrationId: integration.id },
      options,
    );
    await call(
      oauthRouter.completeConnect,
      { state: "state", code: "code" },
      options,
    );

    const startToken = oauth.startConnect.mock.calls[0]?.[1];
    const completeToken = oauth.completeConnect.mock.calls[0]?.[1];
    expect(startToken).toEqual(expect.any(String));
    expect(startToken).not.toBe("");
    expect(completeToken).toBe(startToken);
  });

  it("strips undeclared sensitive fields and marks responses no-store", async () => {
    const leaked = {
      ...integration,
      clientSecret: "client-secret",
      encryptedClientSecret: "ciphertext",
      accounts: [
        {
          id: "account-1",
          revision: 1,
          ref: "oauth:example/1",
          name: "Work",
          needsName: false,
          identityVerified: true,
          grantedScopes: [],
          missingScopes: [],
          status: "connected",
          lastError: null,
          lastErrorAt: null,
          expiresAt: null,
          accessToken: "access-token",
          refreshToken: "refresh-token",
        },
      ],
    };
    const { options, resHeaders } = setup({
      list: () => ({
        redirectUri: "https://assistant.example/oauth/callback",
        integrations: [leaked],
      }),
    });

    const output = await call(oauthRouter.list, undefined, options);

    expect(JSON.stringify(output)).not.toMatch(
      /client-secret|ciphertext|access-token|refresh-token/,
    );
    expect(resHeaders.get("cache-control")).toBe("no-store");
  });

  it("maps service errors to typed responses", async () => {
    const { options } = setup({
      approve: () =>
        err({
          type: "OAUTH_CHANGED" as const,
          data: { message: "changed" },
        }),
    });

    await expect(
      call(
        oauthRouter.approve,
        { id: integration.id, revision: integration.revision },
        options,
      ),
    ).rejects.toMatchObject({ code: "OAUTH_CHANGED", status: 409 });
  });

  it("rejects signed-out access", async () => {
    const { options } = setup();
    options.context.headers = new Headers();

    await expect(
      call(oauthRouter.list, undefined, options),
    ).rejects.toMatchObject({ code: "UNAUTHORIZED", status: 401 });
  });
});
