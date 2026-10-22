import { DatabaseSync } from "node:sqlite";

import { eq } from "drizzle-orm";
import { afterEach, describe, expect, it } from "vite-plus/test";

import {
  oauthAccountTable,
  oauthFlowTable,
} from "@/server/database/oauth.schema";
import { oauthJsonResponse } from "@/server/oauth/fakeOAuthServer";
import {
  OAuthTestHttp,
  oauthConfiguration,
} from "@/server/oauth/oauthLifecycleTestUtils";
import { tokenIdentity } from "@/server/oauth/store";
import { useTestDependencies } from "@/server/testUtils";

const http = new OAuthTestHttp();

describe("OAuthService", () => {
  const { getContainer, nukeAppState } = useTestDependencies({
    oauthHttp: http.http,
  });

  afterEach(() => {
    http.requests.length = 0;
    http.handler = () => {
      throw new Error("Unexpected OAuth request");
    };
    nukeAppState();
  });

  async function declare(
    overrides: Record<string, unknown> = {},
    scopes = ["read", "write"],
    key = "mail",
  ) {
    const result = await getContainer().cradle.oauth.declare({
      key,
      description: "Mail access",
      scopes,
      configuration: oauthConfiguration(overrides),
    });
    return result._unsafeUnwrap();
  }

  async function ready(
    overrides: Record<string, unknown> = {},
    scopes = ["read", "write"],
    key = "mail",
  ) {
    const declared = await declare(overrides, scopes, key);
    const approved = await getContainer().cradle.oauth.approve({
      id: declared.integration.id,
      revision: declared.integration.revision,
    });
    const integration = approved._unsafeUnwrap();
    return (
      await getContainer().cradle.oauth.setClient({
        id: integration.id,
        revision: integration.revision,
        clientId: "client-id",
        ...(integration.activeConfiguration?.clientAuth === "none"
          ? {}
          : { clientSecret: "client-secret-value" }),
      })
    )._unsafeUnwrap();
  }

  async function connect(
    integrationId: string,
    options: {
      accountId?: string;
      subject?: string;
      name?: string;
      accessToken?: string;
      refreshToken?: string;
      scopes?: string;
      session?: string;
    } = {},
  ) {
    const started = await getContainer().cradle.oauth.startConnect(
      {
        integrationId,
        ...(options.accountId === undefined
          ? {}
          : { accountId: options.accountId }),
      },
      options.session ?? "session-1",
    );
    const state = new URL(started._unsafeUnwrap().url).searchParams.get(
      "state",
    );
    if (state === null) throw new Error("missing state");
    http.handler = (request) =>
      request.url.endsWith("/token")
        ? oauthJsonResponse({
            access_token: options.accessToken ?? "access-token-value",
            refresh_token: options.refreshToken ?? "refresh-token-value",
            expires_in: 3600,
            token_type: "Bearer",
            ...(options.scopes === undefined ? {} : { scope: options.scopes }),
          })
        : oauthJsonResponse({
            sub: options.subject ?? "person-1",
            name: options.name ?? "Ada",
          });
    return (
      await getContainer().cradle.oauth.completeConnect(
        { state, code: "authorization-code" },
        options.session ?? "session-1",
      )
    )._unsafeUnwrap();
  }

  it("requires initial approval, replaces scopes immediately, and retains partial access", async () => {
    const declared = await declare({}, ["read", "write"]);
    expect(declared).toMatchObject({
      outcome: "created",
      integration: { activeConfiguration: null, scopes: ["read", "write"] },
    });
    expect(
      (
        await getContainer().cradle.oauth.startConnect(
          { integrationId: declared.integration.id },
          "session",
        )
      )._unsafeUnwrapErr().type,
    ).toBe("OAUTH_NOT_READY");

    const integration = await ready({}, ["read", "write"]);
    await connect(integration.id, { scopes: "read" });
    expect(
      getContainer().cradle.oauth.list().integrations[0]?.accounts[0],
    ).toMatchObject({
      status: "connected",
      grantedScopes: ["read"],
      missingScopes: ["write"],
    });

    const replaced = await declare({}, ["read", "archive"]);
    expect(replaced.integration).toMatchObject({
      pendingConfiguration: null,
      scopes: ["archive", "read"],
    });
    expect(replaced.integration.accounts[0]).toMatchObject({
      status: "connected",
      grantedScopes: ["read"],
      missingScopes: ["archive"],
    });
  });

  it("keeps newer scope replacements when an older configuration proposal is approved", async () => {
    const integration = await ready({}, ["read"]);
    const proposed = await declare(
      { tokenEndpoint: "https://oauth.test/replacement-token" },
      ["read", "write"],
    );
    expect(proposed.integration.pendingConfiguration).not.toBeNull();

    const updated = await declare(
      { tokenEndpoint: "https://oauth.test/replacement-token" },
      ["archive"],
    );
    const approved = await getContainer().cradle.oauth.approve({
      id: integration.id,
      revision: updated.integration.revision,
    });

    expect(approved._unsafeUnwrap()).toMatchObject({
      scopes: ["archive"],
      pendingConfiguration: null,
      activeConfiguration: {
        tokenEndpoint: "https://oauth.test/replacement-token",
      },
    });
  });

  it("keeps multiple identities independent and stable across reconnects", async () => {
    const integration = await ready();
    const first = await connect(integration.id, {
      subject: "person-1",
      name: "Ada",
      scopes: "read",
    });
    await connect(integration.id, {
      subject: "person-2",
      name: "Grace",
      scopes: "write",
      accessToken: "second-access-token",
    });
    const before = getContainer().cradle.oauth.list().integrations[0]?.accounts;
    expect(before?.map((account) => account.ref)).toEqual([
      "oauth:mail/1",
      "oauth:mail/2",
    ]);

    await connect(integration.id, {
      accountId: first.accountId,
      subject: "person-1",
      name: "Changed provider name",
      accessToken: "reconnected-access-token",
    });
    const after = getContainer().cradle.oauth.list().integrations[0]?.accounts;
    expect(after).toHaveLength(2);
    expect(after?.[0]).toMatchObject({ ref: "oauth:mail/1", name: "Ada" });
    expect(after?.[1]).toMatchObject({ ref: "oauth:mail/2", name: "Grace" });
  });

  it("rejects reconnecting an account as another identity without changing its grant", async () => {
    const integration = await ready();
    const linked = await connect(integration.id, {
      subject: "person-1",
      accessToken: "original-access-token",
    });
    const result = await getContainer().cradle.oauth.startConnect(
      { integrationId: integration.id, accountId: linked.accountId },
      "session-1",
    );
    const state = new URL(result._unsafeUnwrap().url).searchParams.get(
      "state",
    ) as string;
    http.handler = (request) =>
      request.url.endsWith("/token")
        ? oauthJsonResponse({
            access_token: "wrong-access-token",
            refresh_token: "wrong-refresh-token",
            expires_in: 3600,
          })
        : oauthJsonResponse({ sub: "person-2", name: "Other" });

    const completed = await getContainer().cradle.oauth.completeConnect(
      { state, code: "code" },
      "session-1",
    );
    expect(completed._unsafeUnwrapErr().type).toBe("OAUTH_IDENTITY_MISMATCH");
    const row = getContainer()
      .cradle.database.select()
      .from(oauthAccountTable)
      .where(eq(oauthAccountTable.id, linked.accountId))
      .get();
    expect(
      getContainer().cradle.secretCipher.decrypt(
        row?.encryptedAccessToken as string,
        tokenIdentity(linked.accountId, "access"),
      ),
    ).toBe("original-access-token");
  });

  it("requires a user name when no trusted identity source exists", async () => {
    const integration = await ready({ identity: { type: "none" } });
    const linked = await connect(integration.id);
    const account =
      getContainer().cradle.oauth.list().integrations[0]?.accounts[0];
    expect(account).toMatchObject({
      id: linked.accountId,
      name: "",
      needsName: true,
      ref: "oauth:mail/1",
    });

    const renamed = await getContainer().cradle.oauth.renameAccount({
      id: linked.accountId,
      revision: account?.revision as number,
      name: "Personal mail",
    });
    expect(renamed._unsafeUnwrap()).toMatchObject({
      name: "Personal mail",
      needsName: false,
      ref: "oauth:mail/1",
    });
  });

  it("binds state to one session and consumes expired or code-less flows once", async () => {
    const integration = await ready();
    const first = await getContainer().cradle.oauth.startConnect(
      { integrationId: integration.id },
      "right-session",
    );
    const state = new URL(first._unsafeUnwrap().url).searchParams.get(
      "state",
    ) as string;
    expect(
      (
        await getContainer().cradle.oauth.completeConnect(
          { state, code: "code" },
          "wrong-session",
        )
      )._unsafeUnwrapErr().type,
    ).toBe("OAUTH_FLOW_INVALID");
    expect(
      (
        await getContainer().cradle.oauth.completeConnect(
          { state },
          "right-session",
        )
      )._unsafeUnwrapErr().type,
    ).toBe("OAUTH_FLOW_INVALID");
    expect(
      (
        await getContainer().cradle.oauth.completeConnect(
          { state, code: "code" },
          "right-session",
        )
      )._unsafeUnwrapErr().type,
    ).toBe("OAUTH_FLOW_INVALID");

    const expired = await getContainer().cradle.oauth.startConnect(
      { integrationId: integration.id },
      "right-session",
    );
    const expiredState = new URL(expired._unsafeUnwrap().url).searchParams.get(
      "state",
    ) as string;
    const flow = getContainer()
      .cradle.database.select()
      .from(oauthFlowTable)
      .get();
    if (flow === undefined) throw new Error("missing flow");
    getContainer()
      .cradle.database.update(oauthFlowTable)
      .set({ expiresAt: new Date(Date.now() - 1) })
      .where(eq(oauthFlowTable.stateHash, flow.stateHash))
      .run();
    expect(
      (
        await getContainer().cradle.oauth.completeConnect(
          { state: expiredState, code: "code" },
          "right-session",
        )
      )._unsafeUnwrapErr().type,
    ).toBe("OAUTH_FLOW_INVALID");
    expect(http.requests).toHaveLength(0);
  });

  it("encrypts credentials and tokens and excludes them from DTOs and SQLite", async () => {
    const integration = await ready({ clientAuth: "client_secret_post" });
    await connect(integration.id, {
      accessToken: "plain-access-secret",
      refreshToken: "plain-refresh-secret",
    });
    const dto = getContainer().cradle.oauth.list();
    expect(JSON.stringify(dto)).not.toContain("plain-access-secret");
    expect(JSON.stringify(dto)).not.toContain("plain-refresh-secret");
    expect(JSON.stringify(dto)).not.toContain("client-secret-value");

    const raw = new DatabaseSync(getContainer().cradle.paths.appDatabaseFile, {
      readOnly: true,
    });
    try {
      const stored = JSON.stringify({
        integrations: raw.prepare("select * from oauth_integration").all(),
        accounts: raw.prepare("select * from oauth_account").all(),
      });
      expect(stored).not.toContain("plain-access-secret");
      expect(stored).not.toContain("plain-refresh-secret");
      expect(stored).not.toContain("client-secret-value");
    } finally {
      raw.close();
    }
  });

  it("preserves links for secret-only rotation but invalidates flows and tokens for sensitive edits", async () => {
    const integration = await ready({ clientAuth: "client_secret_post" });
    const linked = await connect(integration.id);
    await getContainer().cradle.oauth.startConnect(
      { integrationId: integration.id },
      "session",
    );
    const current = getContainer().cradle.oauth.list().integrations[0];
    if (current === undefined) throw new Error("missing integration");
    const rotated = await getContainer().cradle.oauth.setClient({
      id: current.id,
      revision: current.revision,
      clientId: "client-id",
      clientSecret: "replacement-client-secret",
    });
    expect(rotated._unsafeUnwrap().accounts[0]).toMatchObject({
      id: linked.accountId,
      status: "connected",
      ref: "oauth:mail/1",
    });
    expect(
      getContainer().cradle.database.select().from(oauthFlowTable).all(),
    ).toHaveLength(0);

    const proposed = await declare({
      tokenEndpoint: "https://oauth.test/new-token",
      clientAuth: "client_secret_post",
    });
    const approved = await getContainer().cradle.oauth.approve({
      id: proposed.integration.id,
      revision: proposed.integration.revision,
    });
    expect(approved._unsafeUnwrap().accounts[0]).toMatchObject({
      id: linked.accountId,
      status: "reconnect",
      ref: "oauth:mail/1",
    });
    const row = getContainer()
      .cradle.database.select()
      .from(oauthAccountTable)
      .where(eq(oauthAccountTable.id, linked.accountId))
      .get();
    expect(row).toMatchObject({
      encryptedAccessToken: null,
      encryptedRefreshToken: null,
    });
  });

  it("removes local access even when revocation fails", async () => {
    const integration = await ready({
      revocationEndpoint: "https://oauth.test/revoke",
    });
    const linked = await connect(integration.id);
    http.handler = () => oauthJsonResponse({ error: "failure" }, 500);

    const disconnected = await getContainer().cradle.oauth.disconnectAccount({
      id: linked.accountId,
      revision: 1,
    });
    expect(disconnected._unsafeUnwrap()).toEqual({ revocationFailed: true });
    expect(
      getContainer().cradle.database.select().from(oauthAccountTable).all(),
    ).toEqual([]);
    expect(
      getContainer()
        .cradle.secretRuntime.list()
        .find((entry) => entry.key === "oauth:mail/1")?.value,
    ).toBeUndefined();
  });

  function storedRefreshToken(accountId: string) {
    const row = getContainer()
      .cradle.database.select()
      .from(oauthAccountTable)
      .where(eq(oauthAccountTable.id, accountId))
      .get();
    return row?.encryptedRefreshToken == null
      ? null
      : getContainer().cradle.secretCipher.decrypt(
          row.encryptedRefreshToken,
          tokenIdentity(accountId, "refresh"),
        );
  }

  async function approvePending() {
    const current = getContainer().cradle.oauth.list().integrations[0];
    if (current === undefined) throw new Error("missing integration");
    return (
      await getContainer().cradle.oauth.approve({
        id: current.id,
        revision: current.revision,
      })
    )._unsafeUnwrap();
  }

  it("does not change the revision when the same declaration is repeated", async () => {
    const integration = await ready();
    const repeated = await declare();

    expect(repeated.outcome).toBe("unchanged");
    expect(repeated.integration.revision).toBe(integration.revision);
  });

  it("updates the same account when an already linked identity connects again", async () => {
    const integration = await ready();
    await connect(integration.id, { subject: "person-1" });
    await connect(integration.id, {
      subject: "person-1",
      accessToken: "second-access-token",
    });

    const accounts =
      getContainer().cradle.oauth.list().integrations[0]?.accounts;
    expect(accounts?.map((account) => account.ref)).toEqual(["oauth:mail/1"]);
  });

  it("rejects reconnecting an account with the identity of another account", async () => {
    const integration = await ready();
    const first = await connect(integration.id, {
      subject: "person-1",
      refreshToken: "first-refresh-token",
    });
    const second = await connect(integration.id, {
      subject: "person-2",
      refreshToken: "second-refresh-token",
    });

    const started = await getContainer().cradle.oauth.startConnect(
      { integrationId: integration.id, accountId: first.accountId },
      "session-1",
    );
    const state = new URL(started._unsafeUnwrap().url).searchParams.get(
      "state",
    ) as string;
    http.handler = (request) =>
      request.url.endsWith("/token")
        ? oauthJsonResponse({
            access_token: "taken-access-token",
            refresh_token: "taken-refresh-token",
            expires_in: 3600,
          })
        : oauthJsonResponse({ sub: "person-2", name: "Grace" });
    const completed = await getContainer().cradle.oauth.completeConnect(
      { state, code: "code" },
      "session-1",
    );

    expect(completed._unsafeUnwrapErr().type).toBe("OAUTH_IDENTITY_MISMATCH");
    expect(storedRefreshToken(first.accountId)).toBe("first-refresh-token");
    expect(storedRefreshToken(second.accountId)).toBe("second-refresh-token");
  });

  it("keeps tokens when only API hosts or reveal access change", async () => {
    const integration = await ready();
    const linked = await connect(integration.id, {
      refreshToken: "kept-refresh-token",
    });

    await declare({ apiHosts: ["api.example.com", "*.example.org"] });
    const hosts = await approvePending();
    await declare({
      apiHosts: ["api.example.com", "*.example.org"],
      allowReveal: true,
    });
    const reveal = await approvePending();

    expect(hosts.accounts[0]?.status).toBe("connected");
    expect(reveal.accounts[0]?.status).toBe("connected");
    expect(storedRefreshToken(linked.accountId)).toBe("kept-refresh-token");
    expect(
      getContainer()
        .cradle.secretRuntime.list()
        .find((entry) => entry.key === "oauth:mail/1"),
    ).toMatchObject({
      hosts: ["*.example.org", "api.example.com"],
      oauth: { allowReveal: true },
    });
  });

  it("denies reveal after the user disables it", async () => {
    const integration = await ready({ allowReveal: true });
    await connect(integration.id);
    const current = getContainer().cradle.oauth.list().integrations[0];
    if (current === undefined) throw new Error("missing integration");

    const disabled = await getContainer().cradle.oauth.disableReveal({
      id: current.id,
      revision: current.revision,
    });
    const prepared = await getContainer().cradle.secretRuntime.prepare({
      TOKEN: { oauth: "oauth:mail/1", mode: "reveal" },
    });

    expect(disabled._unsafeUnwrap().activeConfiguration?.allowReveal).toBe(
      false,
    );
    expect(prepared._unsafeUnwrapErr().type).toBe("OAUTH_REVEAL_DENIED");
  });

  it("keeps the stored refresh token when a reconnect response omits it", async () => {
    const integration = await ready();
    const linked = await connect(integration.id, {
      refreshToken: "original-refresh-token",
    });
    const started = await getContainer().cradle.oauth.startConnect(
      { integrationId: integration.id, accountId: linked.accountId },
      "session-1",
    );
    const state = new URL(started._unsafeUnwrap().url).searchParams.get(
      "state",
    ) as string;
    http.handler = (request) =>
      request.url.endsWith("/token")
        ? oauthJsonResponse({
            access_token: "new-access-token",
            expires_in: 3600,
          })
        : oauthJsonResponse({ sub: "person-1", name: "Ada" });

    (
      await getContainer().cradle.oauth.completeConnect(
        { state, code: "code" },
        "session-1",
      )
    )._unsafeUnwrap();

    expect(storedRefreshToken(linked.accountId)).toBe("original-refresh-token");
  });

  it("reconnects the same account after an approved identity endpoint change", async () => {
    const integration = await ready();
    const linked = await connect(integration.id, { subject: "person-1" });
    await declare({
      identity: {
        type: "userinfo",
        userinfoEndpoint: "https://oauth.test/v2/userinfo",
        subjectPath: ["sub"],
        namePaths: [["name"]],
      },
    });
    const approved = await approvePending();
    expect(approved.accounts[0]?.status).toBe("reconnect");

    const reconnected = await connect(integration.id, {
      accountId: linked.accountId,
      subject: "person-1",
    });

    expect(reconnected.accountId).toBe(linked.accountId);
    expect(
      getContainer().cradle.oauth.list().integrations[0]?.accounts,
    ).toMatchObject([{ ref: "oauth:mail/1", status: "connected" }]);
  });

  it("rejects reconnecting an unverified account as an identity linked to another account", async () => {
    const integration = await ready({ identity: { type: "none" } });
    const unverified = await connect(integration.id);
    await declare();
    await approvePending();
    const other = await connect(integration.id, {
      subject: "person-2",
      refreshToken: "other-refresh-token",
    });

    const started = await getContainer().cradle.oauth.startConnect(
      { integrationId: integration.id, accountId: unverified.accountId },
      "session-1",
    );
    const state = new URL(started._unsafeUnwrap().url).searchParams.get(
      "state",
    ) as string;
    http.handler = (request) =>
      request.url.endsWith("/token")
        ? oauthJsonResponse({
            access_token: "taken-access-token",
            refresh_token: "taken-refresh-token",
            expires_in: 3600,
          })
        : oauthJsonResponse({ sub: "person-2", name: "Grace" });
    const completed = await getContainer().cradle.oauth.completeConnect(
      { state, code: "code" },
      "session-1",
    );

    expect(completed._unsafeUnwrapErr().type).toBe("OAUTH_IDENTITY_MISMATCH");
    expect(storedRefreshToken(other.accountId)).toBe("other-refresh-token");
    expect(storedRefreshToken(unverified.accountId)).toBeNull();
  });

  it("reports a rejected client during connect as a client settings problem", async () => {
    const integration = await ready();
    const started = await getContainer().cradle.oauth.startConnect(
      { integrationId: integration.id },
      "session-1",
    );
    const state = new URL(started._unsafeUnwrap().url).searchParams.get(
      "state",
    ) as string;
    http.handler = () => oauthJsonResponse({ error: "invalid_client" }, 401);

    const completed = await getContainer().cradle.oauth.completeConnect(
      { state, code: "code" },
      "session-1",
    );

    expect(completed._unsafeUnwrapErr().type).toBe("OAUTH_NOT_READY");
  });

  it("compares normalized granted scopes and ignores protocol scopes", async () => {
    const integration = await ready(
      {
        protocolScopes: ["openid"],
        scopeNormalization: {
          removePrefix: "https://api.example.com/",
          aliases: { "mail.read": "read" },
          caseSensitive: false,
        },
      },
      ["Read", "write"],
    );
    await connect(integration.id, {
      scopes: "openid https://api.example.com/mail.read",
    });

    expect(
      getContainer().cradle.oauth.list().integrations[0]?.accounts[0]
        ?.missingScopes,
    ).toEqual(["write"]);
  });

  it("limits outstanding connections per session", async () => {
    const integration = await ready();
    for (let index = 0; index < 10; index++) {
      (
        await getContainer().cradle.oauth.startConnect(
          { integrationId: integration.id },
          "busy-session",
        )
      )._unsafeUnwrap();
    }

    const limited = await getContainer().cradle.oauth.startConnect(
      { integrationId: integration.id },
      "busy-session",
    );

    expect(limited._unsafeUnwrapErr().type).toBe("OAUTH_INVALID");
  });

  it("revokes the refresh token of every account when an integration is removed", async () => {
    const integration = await ready({
      revocationEndpoint: "https://oauth.test/revoke",
    });
    await connect(integration.id, {
      subject: "person-1",
      refreshToken: "first-refresh-token",
    });
    await connect(integration.id, {
      subject: "person-2",
      refreshToken: "second-refresh-token",
    });
    http.requests.length = 0;
    http.handler = () => oauthJsonResponse({});

    const current = getContainer().cradle.oauth.list().integrations[0];
    const removed = await getContainer().cradle.oauth.removeIntegration({
      id: integration.id,
      revision: current?.revision as number,
    });

    expect(removed._unsafeUnwrap()).toEqual({ revocationFailed: false });
    expect(
      http.requests.map((request) => [request.url, request.body["token"]]),
    ).toEqual([
      ["https://oauth.test/revoke", "first-refresh-token"],
      ["https://oauth.test/revoke", "second-refresh-token"],
    ]);
  });

  it("retires removed integration keys and never reuses account references", async () => {
    const integration = await ready();
    await connect(integration.id);
    const removed = await getContainer().cradle.oauth.removeIntegration({
      id: integration.id,
      revision: getContainer().cradle.oauth.list().integrations[0]
        ?.revision as number,
    });
    expect(removed.isOk()).toBe(true);
    const redeclared = await getContainer().cradle.oauth.declare({
      key: "mail",
      description: "Mail access",
      scopes: ["read"],
      configuration: oauthConfiguration(),
    });
    expect(redeclared._unsafeUnwrapErr().type).toBe("OAUTH_INVALID");
  });
});
