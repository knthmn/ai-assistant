import {
  mkdir,
  readFile,
  readdir,
  truncate,
  writeFile,
} from "node:fs/promises";
import { join } from "node:path";

import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import type {
  ToolExecutionApi,
  ToolRegistration,
} from "@earendil-works/pi-durable";
import { eq } from "drizzle-orm";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import { defaultAccess } from "@/definitions/connection.defn";
import { createConnectionExtension } from "@/server/agent/connectionExtension";
import { oauthAccountTable } from "@/server/database/oauth.schema";
import {
  createFakeOAuthServer,
  oauthJsonResponse,
} from "@/server/oauth/fakeOAuthServer";
import { OAuthProtocolError } from "@/server/oauth/oauthHttp";
import { OAuthTestHttp } from "@/server/oauth/oauthLifecycleTestUtils";
import { useTestDependencies } from "@/server/testUtils";

import { graphRoot } from "./clients/outlookApi";
import { providerRequest } from "./providerRequest";

const http = new OAuthTestHttp();
const all = { ...defaultAccess, write: true, send: true, commands: true };
const ref = "outlook/1";
const tid = "9188040d-6c67-4c5b-b112-36a304b66dad";
const oid = "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee";
const keyIssuer = "https://login.microsoftonline.com/{tenantid}/v2.0";
const issuer = keyIssuer.replace("{tenantid}", tid);
const session = "session";
const clientId = "example-client";
const credentials = { clientId, clientSecret: "example-secret" };
const scopes =
  "Mail.ReadWrite Calendars.ReadWrite https://graph.microsoft.com/Mail.Send";
const token = {
  access_token: "example-access",
  refresh_token: "example-refresh",
  expires_in: 3600,
  scope: scopes,
};

describe("Outlook connections", () => {
  const { getContainer, nukeAppState } = useTestDependencies({
    oauthHttp: http.http,
  });
  afterEach(() => {
    http.requests.length = 0;
    nukeAppState();
  });
  const deps = () => getContainer().cradle;
  const current = () => {
    const connection = deps().connections.list().connections[0];
    if (!connection) throw new Error("No connection");
    return connection;
  };
  async function start(access = all, secretExpires?: string) {
    const result = await deps().connections.change(
      {
        action: "create",
        provider: "outlook",
        ...credentials,
        access,
        secretExpires,
      },
      session,
    );
    return new URL(result._unsafeUnwrap().url ?? "");
  }
  async function finish(
    url: URL,
    owner = oid,
    key = keyIssuer,
    scope = scopes,
  ) {
    const server = await createFakeOAuthServer();
    const idToken = await server.idToken(
      {
        oid: owner,
        tid,
        sub: `app-${url.searchParams.get("state") ?? ""}`,
        preferred_username: "robin@example.com",
      },
      {
        issuer,
        audience: clientId,
        nonce: url.searchParams.get("nonce") ?? "",
      },
    );
    http.handler = ({ url }) =>
      oauthJsonResponse(
        url.endsWith("/token")
          ? { ...token, scope, id_token: idToken }
          : { keys: [{ ...server.publicJwk, issuer: key }] },
      );
    return deps().oauth.completeConnect(
      { state: url.searchParams.get("state") ?? "", code: "example-code" },
      session,
    );
  }
  async function run(name: string, args: Record<string, unknown> = {}) {
    const tools: readonly ToolRegistration[] =
      createConnectionExtension(deps()).tools ?? [];
    const tool = tools.find((t) => t.name === name);
    if (!tool) throw new Error("No tool");
    const result = await tool.execute(
      { connection: ref, ...args },
      {} as ToolExecutionApi,
      BACKGROUND_CONTEXT,
    );
    return (
      result.output?.map((b) => (b.type === "text" ? b.text : "")).join("") ??
      ""
    );
  }
  it("binds the signed tenant and object ID, rejects another issuer and recognizes the same account with a different subject", async () => {
    const url = await start(defaultAccess, "2027-01-01");
    expect(url.hostname).toBe("login.microsoftonline.com");
    expect(url.searchParams.get("scope")?.split(" ")).toEqual([
      "Mail.Read",
      "Calendars.Read",
      "openid",
      "offline_access",
      "profile",
      "email",
    ]);
    expect(url.searchParams.get("code_challenge_method")).toBe("S256");
    (
      await finish(url, oid, issuer, "Mail.Read Calendars.Read")
    )._unsafeUnwrap();
    expect(current()).toMatchObject({
      ref,
      personal: true,
      account: "robin@example.com",
      secretExpires: "2027-01-01",
      access: defaultAccess,
    });
    const wrongIssuer = await finish(
      await start(),
      "bbbbbbbb-bbbb-4ccc-8ddd-eeeeeeeeeeee",
      "https://login.microsoftonline.com/other/v2.0",
    );
    expect(wrongIssuer._unsafeUnwrapErr().type).toBe("OAUTH_UPSTREAM");
    expect((await finish(await start()))._unsafeUnwrapErr().type).toBe(
      "OAUTH_DUPLICATE",
    );
    expect(await run("list_connections")).toContain("2027-01-01");
    expect(await run("list_connections")).not.toMatch(
      /example-secret|example-access|clientId|example-refresh/u,
    );
    const change = await deps().connections.change(
      { ...current(), action: "access", access: all, signIn: false },
      session,
    );
    expect(current().access).toEqual(defaultAccess);
    const signIn = new URL(change._unsafeUnwrap().url ?? "");
    expect(signIn.searchParams.get("scope")).toContain("Mail.Send");
    (await finish(signIn))._unsafeUnwrap();
    expect(current().access).toEqual(all);
    expect(current().missing).toEqual([]);
  });
  it("requests the missing service when re-enabling partially granted access", async () => {
    (
      await finish(await start(), oid, issuer, "Mail.ReadWrite Calendars.Read")
    )._unsafeUnwrap();
    expect(current().missing).toEqual(["calendar"]);
    expect(
      await run("calendar_save", { calendar: "primary", title: "Meeting" }),
    ).toContain("Missing calendar permission for Change");
    const access = { ...defaultAccess, commands: true };
    (
      await deps().connections.change(
        { ...current(), action: "access", access, signIn: false },
        session,
      )
    )._unsafeUnwrap();
    const result = (
      await deps().connections.change(
        {
          ...current(),
          action: "access",
          access: { ...access, write: true },
          signIn: false,
        },
        session,
      )
    )._unsafeUnwrap();
    expect(result.url).toContain("Calendars.ReadWrite");
    expect(current().access).toEqual(access);
    expect(current().status).toBe("connected");
  });
  it("requires approval only on a Microsoft approval failure", async () => {
    const url = await start();
    const state = url.searchParams.get("state") ?? "";
    const result = await deps().oauth.completeConnect(
      { state, error: "admin_consent_required" },
      session,
    );
    expect(result._unsafeUnwrapErr().type).toBe("OAUTH_ADMIN_REQUIRED");
    expect(deps().connections.list().connections).toHaveLength(0);
  });
  it("checks guests before any event changes with Send off, including removing the last guest", async () => {
    (await finish(await start({ ...all, send: false })))._unsafeUnwrap();
    http.requests.length = 0;
    const event = {
      id: "event",
      type: "singleInstance",
      isAllDay: false,
      isOrganizer: true,
      isOnlineMeeting: false,
      responseRequested: true,
      "@odata.etag": 'W/"version"',
      attendees: [
        { type: "required", emailAddress: { address: "friend@example.org" } },
      ],
    };
    http.handler = () => oauthJsonResponse(event);
    const target = { calendar: "primary", eventId: event.id };
    expect(
      await run("calendar_save", {
        calendar: "primary",
        title: "Lunch",
        guests: ["friend@example.org"],
      }),
    ).toContain("Send is off");
    expect(await run("calendar_save", { ...target, guests: [] })).toContain(
      "Send is off",
    );
    expect(await run("calendar_delete", target)).toContain("Send is off");
    http.handler = () =>
      oauthJsonResponse({
        ...event,
        isOrganizer: false,
        organizer: { emailAddress: { address: "friend@example.org" } },
        attendees: [],
      });
    expect(await run("calendar_delete", target)).toContain("Send is off");
    expect(await run("calendar_save", { ...target, title: "Lunch" })).toContain(
      "calendar_respond",
    );
    expect(
      await run("calendar_respond", { ...target, response: "declined" }),
    ).toContain("Send is off");
    expect(http.requests.map((r) => r.init.method)).toEqual([
      "GET",
      "GET",
      "GET",
      "GET",
    ]);
  });
  it("refreshes a rejected bearer without repeating the send", async () => {
    (await finish(await start()))._unsafeUnwrap();
    http.requests.length = 0;
    http.handler = ({ url }) =>
      url.endsWith("/token")
        ? oauthJsonResponse(token)
        : oauthJsonResponse({}, 401);
    expect(
      await run("mail_send", { to: ["friend@example.org"], body: "hi" }),
    ).toContain("Check the result");
    expect(http.requests.map((r) => new URL(r.url).pathname)).toEqual([
      "/v1.0/me/sendMail",
      "/common/oauth2/v2.0/token",
    ]);
  });
  it("keeps a default calendar window stable across output cursor reads", async () => {
    (await finish(await start()))._unsafeUnwrap();
    const interval = { dateTime: "2027-01-11T00:00:00", timeZone: "UTC" };
    http.handler = () =>
      oauthJsonResponse({
        value: [
          {
            id: "event",
            type: "singleInstance",
            isAllDay: false,
            attendees: [],
            start: interval,
            end: interval,
            body: { contentType: "text", content: "x".repeat(42000) + "last" },
          },
        ],
      });
    const first = await run("calendar_list", { calendar: "primary" });
    const outputCursor = /outputCursor: (\S+)/u.exec(first)?.[1];
    expect(outputCursor).toBeDefined();
    const next = Date.now() + 61000;
    const clock = vi.spyOn(Date, "now").mockReturnValue(next);
    try {
      expect(
        await run("calendar_list", { calendar: "primary", outputCursor }),
      ).toContain("last");
    } finally {
      clock.mockRestore();
    }
  });
  it("requires administrator approval if Microsoft demands it during token renewal", async () => {
    const { accountId } = (await finish(await start()))._unsafeUnwrap();
    deps()
      .database.update(oauthAccountTable)
      .set({ expiresAt: new Date(0) })
      .where(eq(oauthAccountTable.id, accountId))
      .run();
    http.handler = () =>
      oauthJsonResponse({ error: "invalid_grant", error_codes: [90094] }, 400);
    expect(await run("mail_search")).toContain("administrator");
    expect(current().status).toBe("approval");
  });
  it("clears the expiry on replacement and repairs an expired client without signing in or revealing the secret", async () => {
    const { accountId } = (
      await finish(await start(all, "2027-02-01"))
    )._unsafeUnwrap();
    deps()
      .database.update(oauthAccountTable)
      .set({ expiresAt: new Date(0) })
      .where(eq(oauthAccountTable.id, accountId))
      .run();
    http.handler = () =>
      oauthJsonResponse(
        {
          error: "invalid_client",
          error_codes: [7000222],
          error_description: "private-error",
        },
        401,
      );
    expect(await run("mail_search")).toContain(
      "outlook/1: Replace the expired secret",
    );
    expect(current().status).toBe("expired");
    expect(deps().secretRuntime.list()).toHaveLength(0);
    const { id, revision } = current();
    const changed = await deps().connections.change(
      { id, revision, action: "client", clientId, clientSecret: "replacement" },
      session,
    );
    expect(changed._unsafeUnwrap()).toEqual({});
    expect(current().secretExpires).toBeUndefined();
    http.handler = ({ url, body }) => {
      if (url.endsWith("/token")) {
        expect(body["client_secret"]).toBe("replacement");
        return oauthJsonResponse(token);
      }
      return oauthJsonResponse({ value: [] });
    };
    expect(await run("mail_search")).toContain('"messages":[]');
    expect(current().status).toBe("connected");
  });
  it("limits command injection to Graph and removes bindings when commands are disabled", async () => {
    (await finish(await start()))._unsafeUnwrap();
    const runtime = deps().secretRuntime;
    const binding = { TOKEN: `connection:${ref}` };
    expect(
      (await runtime.prepare(binding))._unsafeUnwrap()["TOKEN"],
    ).not.toContain("example-access");
    const hosts = runtime
      .list()
      .find((item) => item.key === binding.TOKEN)?.hosts;
    expect(new Set(hosts)).toEqual(new Set(["graph.microsoft.com"]));
    expect(
      (
        await runtime.prepare({
          TOKEN: { mode: "reveal", oauth: binding.TOKEN },
        })
      ).isErr(),
    ).toBe(true);
    await deps().connections.change(
      { ...current(), action: "access", access: defaultAccess, signIn: false },
      session,
    );
    expect((await runtime.prepare(binding)).isErr()).toBe(true);
    expect(await run("mail_send", { body: "hi" })).toContain("Send is off");
    expect(
      await run("calendar_respond", {
        calendar: "primary",
        eventId: "event",
        response: "accepted",
      }),
    ).toContain("Change is off");
    const length = http.requests.length;
    expect(
      (
        await deps().connections.change(
          { ...current(), action: "disconnect" },
          session,
        )
      ).isOk(),
    ).toBe(true);
    expect(http.requests).toHaveLength(length);
    expect(deps().connections.list().connections).toHaveLength(0);
  });
  it("checks Change before starting a large send, not for direct sends, and does not retry unknown outcomes", async () => {
    (
      await finish(await start({ ...defaultAccess, send: true }))
    )._unsafeUnwrap();
    const root = deps().paths.workspace;
    await mkdir(root, { recursive: true });
    await writeFile(join(root, "attachment"), "");
    await truncate(join(root, "attachment"), 2 * 1024 * 1024 + 1);
    http.requests.length = 0;
    const mail = { to: ["test@example.com"], body: "hi" };
    expect(
      await run("mail_send", { ...mail, files: ["/workspace/attachment"] }),
    ).toContain("Change is off");
    expect(http.requests).toHaveLength(0);
    http.handler = () => oauthJsonResponse(null, 202);
    expect(await run("mail_send", mail)).toContain('"accepted":true');
    expect(http.requests[0]?.url).toBe(`${graphRoot}/sendMail`);
    http.handler = () => oauthJsonResponse({ error: "private" }, 503);
    expect(await run("mail_send", mail)).toMatch(
      /outlook\/1: The result is unknown/u,
    );
    http.handler = () =>
      oauthJsonResponse({ error: "private" }, 429, { "retry-after": "15" });
    const limited = await run("mail_send", mail);
    expect(limited).toContain("in 15 seconds");
    expect(limited).not.toContain("private");
    expect(http.requests).toHaveLength(3);
  });
  it("warns about excluded folders even on the first chunk of long search results", async () => {
    (await finish(await start()))._unsafeUnwrap();
    http.handler = ({ url }) =>
      oauthJsonResponse(
        url.endsWith("/$batch")
          ? {
              responses: [
                {
                  id: "0",
                  status: 200,
                  body: {
                    id: "AAkAExample",
                    parentFolderId: "folder",
                    isRead: true,
                    isDraft: false,
                    categories: [],
                    toRecipients: Array.from({ length: 1200 }, () => ({
                      emailAddress: {
                        address: "recipient-with-a-long-address@example.org",
                      },
                    })),
                  },
                },
              ],
            }
          : { value: [{ id: "AQMkExample" }] },
      );
    const result = await run("mail_search", { query: "subject:invoice" });
    expect(result).toContain("Partial result");
    expect(result).toContain("folder:junkemail");
    expect(result).toContain("folder:deleteditems");
  });
  it("saves the original bytes and reports their actual size, not Graph's estimate", async () => {
    (await finish(await start()))._unsafeUnwrap();
    const root = deps().paths.workspace;
    await mkdir(root, { recursive: true });
    const bytes = Uint8Array.from({ length: 328 }, (_, i) => i % 256);
    http.handler = ({ url }) =>
      oauthJsonResponse(
        url.endsWith("/$value")
          ? bytes
          : {
              "@odata.type": "#microsoft.graph.fileAttachment",
              id: "a",
              name: "invoice.csv",
              size: 730,
            },
      );
    const result = await run("mail_download", {
      messageId: "one",
      attachmentId: "a",
    });
    expect(result).toContain('"size":328');
    const name = (await readdir(root)).find((file) =>
      file.endsWith("-invoice.csv"),
    );
    if (!name) throw new Error("No saved attachment");
    expect(result).toContain(`/workspace/${name}`);
    expect((await readFile(join(root, name))).equals(bytes)).toBe(true);
  });
  it("reports the byte limit when Graph exceeds it during download", async () => {
    (await finish(await start()))._unsafeUnwrap();
    http.handler = ({ url }) => {
      if (url.endsWith("/$value"))
        throw new OAuthProtocolError("invalid_response", "private");
      return oauthJsonResponse({
        "@odata.type": "#microsoft.graph.fileAttachment",
        id: "a",
        size: 730,
      });
    };
    const result = await run("mail_download", {
      messageId: "one",
      attachmentId: "a",
    });
    expect(http.requests.at(-1)?.init.responseLimit).toBe(24 * 1024 * 1024);
    expect(result).toContain("24 MiB");
    expect(result).not.toContain("private");
  });
  it("separates binary reads, bearer requests and unauthenticated upload chunks and rechecks access", async () => {
    (await finish(await start()))._unsafeUnwrap();
    const request = providerRequest(deps(), ref, "mail", ["write", "send"]);
    const bytes = new Uint8Array([0, 255, 1]);
    http.handler = () => oauthJsonResponse(bytes);
    const result = await request({
      url: `${graphRoot}/messages/one/attachments/two/$value`,
      method: "GET",
      binary: true,
    });
    expect(new Uint8Array(await result.arrayBuffer())).toEqual(bytes);
    expect(http.requests.at(-1)?.init.headers?.["Authorization"]).toBe(
      "Bearer example-access",
    );
    const url = "https://outlook.office.com/api/v2.0/upload";
    const chunk = {
      upload: true,
      method: "PUT" as const,
      url,
      headers: { "Content-Range": "bytes 0-2/3" },
      body: bytes,
    };
    await expect(request({ ...chunk, upload: false })).rejects.toThrow(
      "Invalid provider destination",
    );
    await expect(request({ ...chunk, url: graphRoot })).rejects.toThrow(
      "Invalid provider destination",
    );
    http.handler = () => oauthJsonResponse(null, 201);
    await request(chunk);
    expect(http.requests.at(-1)?.init.headers).toEqual({
      ...chunk.headers,
      "Content-Type": "application/octet-stream",
    });
    await deps().connections.change(
      { ...current(), action: "access", access: defaultAccess, signIn: false },
      session,
    );
    await expect(request(chunk)).rejects.toThrow("Change is off");
  });
});
