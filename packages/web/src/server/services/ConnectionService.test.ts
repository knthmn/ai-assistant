import { afterEach, describe, expect, it } from "vite-plus/test";

import { defaultAccess } from "@/definitions/connection.defn";
import { oauthJsonResponse } from "@/server/oauth/fakeOAuthServer";
import { OAuthTestHttp } from "@/server/oauth/oauthLifecycleTestUtils";
import { useTestDependencies } from "@/server/testUtils";

const http = new OAuthTestHttp();
describe("Built-in accounts", () => {
  const { getContainer, nukeAppState } = useTestDependencies({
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
  function finish(url: string, sub = "first") {
    http.handler = ({ url }) =>
      oauthJsonResponse(
        url.endsWith("/token")
          ? {
              access_token: `access-${sub}`,
              refresh_token: `refresh-${sub}`,
              token_type: "Bearer",
              expires_in: 3600,
              scope: "https://www.googleapis.com/auth/gmail.readonly",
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
});
