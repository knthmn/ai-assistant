import { call } from "@orpc/server";
import { afterEach, describe, expect, it } from "vite-plus/test";

import { defaultAccess } from "@/definitions/connection.defn";
import { oauthAccountTable } from "@/server/database/oauth.schema";
import { oauthRouter } from "@/server/endpoints/oauth.router";
import { oauthJsonResponse } from "@/server/oauth/fakeOAuthServer";
import { OAuthTestHttp } from "@/server/oauth/oauthLifecycleTestUtils";
import { useTestDependencies } from "@/server/testUtils";

const http = new OAuthTestHttp();
describe("Built-in accounts", () => {
  const { getContainer, nukeAppState, signedInHeaders, agentSubmissions } =
    useTestDependencies({
      oauthHttp: http.http,
    });
  afterEach(() => {
    http.requests.length = 0;
    nukeAppState();
  });
  async function start(commands = false) {
    const started = await getContainer().cradle.connections.change(
      {
        action: "create",
        provider: "google",
        clientId: "example-client",
        clientSecret: "example-secret",
        access: { ...defaultAccess, commands },
      },
      "session",
    );
    const url = new URL(started._unsafeUnwrap().url ?? "");
    expect(url.hostname).toBe("accounts.google.com");
    expect(url.searchParams.get("scope")).toContain("gmail.readonly");
    expect(url.searchParams.get("scope")).not.toContain("gmail.send");
    return url.href;
  }
  function finish(
    url: string,
    sub = "first",
    scope = "https://www.googleapis.com/auth/gmail.readonly",
  ) {
    http.handler = ({ url }) =>
      oauthJsonResponse(
        url.endsWith("/token")
          ? {
              access_token: `access-${sub}`,
              refresh_token: `refresh-${sub}`,
              token_type: "Bearer",
              expires_in: 3600,
              scope,
            }
          : { sub, email: `${sub}@example.com` },
      );
    return getContainer().cradle.oauth.completeConnect(
      {
        state: new URL(url).searchParams.get("state") ?? "",
        code: "example-code",
      },
      "session",
    );
  }
  function current() {
    const item = getContainer().cradle.connections.list().connections[0];
    if (!item) throw new Error("Missing connection");
    return item;
  }
  it("upgrades a mail connection only after consent and keeps granted services usable", async () => {
    const { connections, secretRuntime } = getContainer().cradle;
    const initial = await start();
    expect(initial).not.toContain("drive");
    const mail =
      "https://www.googleapis.com/auth/gmail.readonly https://www.googleapis.com/auth/calendar.readonly";
    (await finish(initial, "first", mail))._unsafeUnwrap();
    expect(current().missing).toEqual([]);
    const access = {
      ...defaultAccess,
      fileRead: true,
      fileWrite: true,
      commands: true,
    };
    const update = async (signIn: boolean) => {
      const change = (
        await connections.change(
          { ...current(), action: "access", access, signIn },
          "session",
        )
      )._unsafeUnwrap();
      if (!change.url) throw new Error("Missing sign-in URL");
      return change.url;
    };
    const consent = await update(false);
    expect(new URL(consent).searchParams.get("scope")?.split(" ")).toEqual(
      expect.arrayContaining([
        "https://www.googleapis.com/auth/drive.readonly",
        "https://www.googleapis.com/auth/drive",
      ]),
    );
    expect(current().access.fileRead).toBeFalsy();
    expect(current().access.read).toBe(true);
    expect(current().missing).toEqual([]);
    (
      await finish(
        consent,
        "first",
        `${mail} https://www.googleapis.com/auth/drive.readonly`,
      )
    )._unsafeUnwrap();
    expect(current()).toMatchObject({
      access: { ...access, fileWrite: false },
      declined: ["fileWrite"],
      missing: ["drive", "sheets"],
    });
    const binding = secretRuntime
      .list()
      .find((s) => s.key === "connection:google/1");
    expect(new Set(binding?.hosts)).toEqual(
      new Set([
        "www.googleapis.com",
        "sheets.googleapis.com",
        "gmail.googleapis.com",
      ]),
    );
    const retry = await update(true);
    (
      await finish(
        retry,
        "first",
        `${mail} https://www.googleapis.com/auth/drive`,
      )
    )._unsafeUnwrap();
    expect(current()).toMatchObject({ access, missing: [] });
    const restrict = await connections.change(
      {
        ...current(),
        action: "access",
        access: { ...access, fileRead: false },
        signIn: false,
      },
      "session",
    );
    expect(restrict._unsafeUnwrap().url).toBeUndefined();
    expect(current().access.fileRead).toBe(false);
    expect(current().access.fileWrite).toBe(true);
  });
  it("reports denied mail access even when only the Drive grant succeeds", async () => {
    const { connections } = getContainer().cradle;
    const consent = (
      await connections.change(
        {
          action: "create",
          provider: "google",
          clientId: "example",
          clientSecret: "example-key",
          access: { ...defaultAccess, fileRead: true },
        },
        "session",
      )
    )._unsafeUnwrap();
    (
      await finish(
        consent.url ?? "",
        "first",
        "https://www.googleapis.com/auth/drive.readonly",
      )
    )._unsafeUnwrap();
    expect(current()).toMatchObject({
      access: { read: false, fileRead: true },
      declined: ["read"],
      missing: ["mail", "calendar"],
    });
  });
  it("isolates built-in credentials from custom OAuth, command use, and other identities", async () => {
    const { oauth, secretRuntime, connections } = getContainer().cradle;
    const account = (await finish(await start()))._unsafeUnwrap();
    const c = current();
    expect(c).toMatchObject({
      access: defaultAccess,
      missing: ["calendar"],
      name: "first@example.com",
    });
    expect(JSON.stringify(c)).not.toContain("example-secret");
    expect(oauth.list().integrations).toEqual([]);
    expect(
      (await oauth.startConnect({ integrationId: c.id }, "session")).isErr(),
    ).toBe(true);
    expect(
      (
        await oauth.renameAccount({
          id: account.accountId,
          name: "other",
          revision: 1,
        })
      ).isErr(),
    ).toBe(true);
    expect((await oauth.removeIntegration(c)).isErr()).toBe(true);
    expect(
      (await secretRuntime.prepare({ TOKEN: `connection:${c.ref}` })).isErr(),
    ).toBe(true);
    expect((await finish(await start())).isErr()).toBe(true);
    const change = await connections.change(
      {
        ...c,
        action: "access",
        access: { ...c.access, send: true },
        signIn: true,
      },
      "session",
    );
    expect(
      (await finish(change._unsafeUnwrap().url ?? "", "other")).isErr(),
    ).toBe(true);
    expect(current().access.send).toBe(false);
    expect(
      (
        await connections.change({ ...c, action: "disconnect" }, "session")
      ).isErr(),
    ).toBe(true);
  });
  it("uses a placeholder, blocks reveal, and disables running bindings on save", async () => {
    const { secretRuntime, connections } = getContainer().cradle;
    await finish(await start(true));
    const c = current();
    const ref = `connection:${c.ref}`;
    const env = (await secretRuntime.prepare({ TOKEN: ref }))._unsafeUnwrap();
    expect(env["TOKEN"]).not.toContain("access-first");
    expect(
      (
        await secretRuntime.prepare({ TOKEN: { mode: "reveal", oauth: ref } })
      ).isErr(),
    ).toBe(true);
    expect((await secretRuntime.ensureOAuth(ref)).isOk()).toBe(true);
    await connections.change(
      { ...c, action: "access", access: defaultAccess, signIn: false },
      "session",
    );
    expect((await secretRuntime.ensureOAuth(ref)).isErr()).toBe(true);
    expect(
      secretRuntime.list().find((s) => s.placeholder === env["TOKEN"]),
    ).toBeUndefined();
    await connections.change({ ...current(), action: "disconnect" }, "session");
    expect(http.requests.at(-1)?.body["token"]).toBe("refresh-first");
    await finish(await start());
    expect(current().ref).not.toBe(c.ref);
  });
  it("defers new switches during consent and disables the account while revoking stale permissions", async () => {
    const { connections, secretRuntime } = getContainer().cradle;
    (await finish(await start()))._unsafeUnwrap();
    const old = current();
    const ref = `connection:${old.ref}`;
    const next = await connections.change(
      {
        ...old,
        action: "access",
        access: { ...defaultAccess, commands: true, send: true },
        signIn: false,
      },
      "session",
    );
    expect(current().access).toEqual(defaultAccess);
    expect((await secretRuntime.prepare({ TOKEN: ref })).isErr()).toBe(true);
    (await finish(next._unsafeUnwrap().url ?? ""))._unsafeUnwrap();
    expect(current().access).toEqual({ ...defaultAccess, commands: true });
    const updated = await connections.change(
      {
        ...current(),
        action: "access",
        access: { ...defaultAccess, read: false, commands: true },
        signIn: true,
      },
      "session",
    );
    expect(updated._unsafeUnwrap().url).toBeDefined();
    expect(http.requests.at(-1)?.url).toContain("/revoke");
    expect(current().status).toBe("reconnect");
    expect((await secretRuntime.prepare({ TOKEN: ref })).isErr()).toBe(true);
  });
  it("applies a secret change without signing in but disables the old account on client ID changes", async () => {
    const { connections } = getContainer().cradle;
    (await finish(await start()))._unsafeUnwrap();
    const before = current();
    const change = await connections.change(
      {
        ...before,
        action: "client",
        clientId: "example-client",
        clientSecret: "replacement-secret",
      },
      "session",
    );
    expect(change._unsafeUnwrap()).toEqual({});
    expect(current().status).toBe("connected");
    const replace = await connections.change(
      {
        ...current(),
        action: "client",
        clientId: "second-client",
        clientSecret: "second-secret",
      },
      "session",
    );
    expect(replace._unsafeUnwrap().url).toContain("second-client");
    expect(current().status).toBe("reconnect");
  });
  it("links a Google account through authenticated Settings without waking the assistant", async () => {
    const cradle = getContainer().cradle;
    const context = {
      cradle,
      headers: signedInHeaders(),
      resHeaders: new Headers(),
    };
    const input = {
      action: "create",
      provider: "google",
      clientId: "example-web",
      clientSecret: "example-client-secret",
      access: defaultAccess,
    } as const;
    await expect(
      call(oauthRouter.changeConnection, input, {
        context: { ...context, headers: new Headers() },
      }),
    ).rejects.toMatchObject({ code: "UNAUTHORIZED" });
    const start = await call(oauthRouter.changeConnection, input, { context });
    expect(context.resHeaders.get("Cache-Control")).toBe("no-store");
    const state = new URL(start.url ?? "").searchParams.get("state") ?? "";
    http.handler = ({ url }) =>
      url.endsWith("/token")
        ? oauthJsonResponse({
            access_token: "example-access-token",
            refresh_token: "example-refresh-token",
            token_type: "Bearer",
            expires_in: 3600,
            scope: "https://www.googleapis.com/auth/gmail.readonly",
          })
        : oauthJsonResponse({
            sub: "account-id",
            email: "example@example.com",
          });
    const connected = await call(
      oauthRouter.completeConnect,
      { state, code: "example-code" },
      { context },
    );
    expect(connected.connection).toBe(true);
    const result = await call(oauthRouter.connections, undefined, { context });
    expect(result.connections).toMatchObject([
      {
        id: connected.integrationId,
        ref: "google/1",
        account: "example@example.com",
        missing: ["calendar"],
      },
    ]);
    expect(JSON.stringify(result)).not.toMatch(
      /example-client-secret|example-access-token|example-refresh-token/u,
    );
    expect(
      (await call(oauthRouter.list, undefined, { context })).integrations,
    ).toEqual([]);
    expect(agentSubmissions).toHaveLength(0);
  });
  const bot = (id = "bot-1", owner = "workspace") => ({
    object: "user",
    id,
    type: "bot",
    name: "Recipes",
    bot: { owner: { type: owner }, workspace_name: "Example workspace" },
  });
  function connect(token = "example-token", access = defaultAccess) {
    return getContainer().cradle.connections.change(
      { action: "connect", provider: "notion", token, access },
      "session",
    );
  }
  it("stores a checked Notion token once per bot and numbers each provider separately", async () => {
    const { secretRuntime, oauth, database } = getContainer().cradle;
    await finish(await start());
    http.handler = () => oauthJsonResponse(bot());
    const added = await connect("example-token", {
      ...defaultAccess,
      send: true,
      commands: true,
    });
    expect(added._unsafeUnwrap()).toEqual({});
    expect(http.requests.at(-1)?.url).toBe(
      "https://api.notion.com/v1/users/me",
    );
    const list = getContainer().cradle.connections.list().connections;
    const item = list.find((c) => c.provider === "notion");
    expect(item).toMatchObject({
      ref: "notion/1",
      name: "Recipes",
      account: "Example workspace",
      access: { ...defaultAccess, commands: true },
      missing: [],
      status: "connected",
    });
    expect(item).not.toHaveProperty("clientId");
    expect(JSON.stringify(list)).not.toContain("example-token");
    expect(
      JSON.stringify(database.select().from(oauthAccountTable).all()),
    ).not.toContain("example-token");
    expect(oauth.list().integrations).toEqual([]);
    expect((await connect("second-token"))._unsafeUnwrap()).toEqual({
      existingId: item?.id,
    });
    http.handler = () => oauthJsonResponse(bot("bot-2"));
    await connect("third-token");
    expect(
      getContainer()
        .cradle.connections.list()
        .connections.map((c) => c.ref),
    ).toEqual(["google/1", "notion/1", "notion/2"]);
    const env = (
      await secretRuntime.prepare({ TOKEN: "connection:notion/1" })
    )._unsafeUnwrap();
    expect(env["TOKEN"]).not.toContain("example-token");
    expect(
      secretRuntime.list().find((s) => s.placeholder === env["TOKEN"]),
    ).toMatchObject({ hosts: ["api.notion.com"], value: "example-token" });
    expect(
      (
        await secretRuntime.prepare({
          TOKEN: { mode: "reveal", oauth: "connection:notion/1" },
        })
      ).isErr(),
    ).toBe(true);
  });
  it.each([
    ["OAUTH_RECONNECT", () => oauthJsonResponse({}, 401)],
    ["OAUTH_UPSTREAM", () => oauthJsonResponse({}, 503)],
    ["OAUTH_INVALID", () => oauthJsonResponse(bot("bot-1", "user"))],
  ] as const)(
    "saves nothing when the check fails with %s",
    async (type, reply) => {
      http.handler = reply;
      expect((await connect())._unsafeUnwrapErr().type).toBe(type);
      expect(getContainer().cradle.connections.list().connections).toEqual([]);
    },
  );
  it("replaces a token only with one of the same bot and disconnects without a request", async () => {
    const { connections, secretRuntime } = getContainer().cradle;
    http.handler = () => oauthJsonResponse(bot());
    await connect("first-token", { ...defaultAccess, commands: true });
    const before = current();
    const replace = (token: string) =>
      connections.change({ ...current(), action: "token", token }, "session");
    http.handler = () => oauthJsonResponse(bot("bot-2"));
    expect((await replace("other-token"))._unsafeUnwrapErr().type).toBe(
      "OAUTH_IDENTITY_MISMATCH",
    );
    expect(secretRuntime.list()).toMatchObject([{ value: "first-token" }]);
    http.handler = () => oauthJsonResponse(bot());
    expect((await replace("second-token")).isOk()).toBe(true);
    expect(secretRuntime.list()).toMatchObject([{ value: "second-token" }]);
    expect(current()).toMatchObject({
      ref: before.ref,
      name: before.name,
      access: before.access,
    });
    const requests = http.requests.length;
    const removed = await connections.change(
      { ...current(), action: "disconnect" },
      "session",
    );
    expect(removed._unsafeUnwrap()).toEqual({ revocationFailed: false });
    expect(http.requests).toHaveLength(requests);
    expect(secretRuntime.list()).toEqual([]);
    await connect("third-token");
    expect(current().ref).toBe("notion/2");
  });
});
