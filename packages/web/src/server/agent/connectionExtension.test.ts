import {
  mkdir,
  readFile,
  symlink,
  writeFile,
  truncate,
} from "node:fs/promises";
import { join, basename } from "node:path";

import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import { boundOutput } from "@earendil-works/chord/output";
import { validateToolArguments } from "@earendil-works/pi-ai/utils/validation";
import type {
  ToolExecutionApi,
  ToolRegistration,
} from "@earendil-works/pi-durable";
import { eq } from "drizzle-orm";
import { afterEach, describe, expect, it } from "vite-plus/test";

import {
  defaultAccess,
  type ConnectionAccess,
} from "@/definitions/connection.defn";
import { createConnectionExtension } from "@/server/agent/connectionExtension";
import {
  googleConfiguration,
  requestPermissions,
} from "@/server/connections/google";
import { providerRequest } from "@/server/connections/providerRequest";
import { oauthIntegrationTable } from "@/server/database/oauth.schema";
import { oauthJsonResponse } from "@/server/oauth/fakeOAuthServer";
import {
  OAuthTestHttp,
  seedOAuthAccount,
  seedOAuthIntegration,
} from "@/server/oauth/oauthLifecycleTestUtils";
import { useTestDependencies } from "@/server/testUtils";

const all = { ...defaultAccess, write: true, send: true };
const ref = "google/1";
const target = { calendar: "primary", eventId: "example" };
const raw = {
  id: "one",
  threadId: "t1",
  payload: {
    headers: [
      { name: "From", value: "Ada <ada@example.com>" },
      { name: "Message-Id", value: "<example@example.com>" },
    ],
    parts: [
      {
        partId: "1.0",
        filename: "../malicious.txt",
        body: { size: 4, attachmentId: "file" },
      },
    ],
  },
};
const guest = { email: "other@example.com" };
const self = { email: "me@example.com", self: true };
const event = {
  id: "example",
  etag: '"one"',
  summary: "private",
  attendees: [guest, self],
  organizer: guest,
};
describe("connection tools", () => {
  const http = new OAuthTestHttp();
  const { getContainer, nukeAppState } = useTestDependencies({
    oauthHttp: http.http,
  });
  afterEach(() => {
    http.requests.length = 0;
    nukeAppState();
  });
  function setup(
    access: ConnectionAccess = all,
    scopes = requestPermissions(all),
  ) {
    const deps = getContainer().cradle;
    const row = seedOAuthIntegration(deps, {
      key: `connection:${ref}`,
      configuration: googleConfiguration,
      clientSecret: "example-key",
      scopes,
    });
    deps.database
      .update(oauthIntegrationTable)
      .set({ connection: { provider: "google", access, requested: access } })
      .where(eq(oauthIntegrationTable.id, row.id))
      .run();
    seedOAuthAccount(deps, row.id, {
      name: self.email,
      scopes,
      expiresAt: null,
    });
    deps.oauthRuntime.publish();
    http.handler = () => oauthJsonResponse({ id: "created" });
    const tools: readonly ToolRegistration[] =
      createConnectionExtension(deps).tools ?? [];
    async function run(name: string, args: Record<string, unknown> = {}) {
      const tool = tools.find((t) => t.name === name);
      if (!tool) throw new Error("Missing tool");
      const result = await tool.execute(
        { connection: ref, ...args },
        {} as ToolExecutionApi,
        BACKGROUND_CONTEXT,
      );
      return (
        result.output
          ?.map((block) => (block.type === "text" ? block.text : ""))
          .join("") ?? ""
      );
    }
    return { run, tools, deps, workspace: deps.paths.workspace };
  }
  it("resolves credentials and permissions independently for two accounts", async () => {
    const { run, deps } = setup();
    const row = seedOAuthIntegration(deps, {
      id: "second",
      key: "connection:google/2",
      configuration: googleConfiguration,
      clientSecret: "second-key",
    });
    deps.database
      .update(oauthIntegrationTable)
      .set({
        connection: {
          provider: "google",
          access: defaultAccess,
          requested: defaultAccess,
        },
      })
      .where(eq(oauthIntegrationTable.id, row.id))
      .run();
    seedOAuthAccount(deps, row.id, {
      id: "second",
      name: "second@example.com",
      accessToken: "second-token",
      scopes: requestPermissions(all),
      expiresAt: null,
    });
    http.handler = () => oauthJsonResponse({ messages: [] });
    await run("mail_search", { connection: "google/2" });
    expect(
      await run("mail_send", {
        connection: "google/2",
        body: "hi",
        to: ["someone@example.com"],
      }),
    ).toContain("Send is off");
    await run("mail_search");
    expect(http.requests.map((r) => r.init.headers?.["Authorization"])).toEqual(
      ["Bearer second-token", "Bearer access-token"],
    );
  });
  it("reports partial grants without exposing credentials and never falls back", async () => {
    const { run, tools } = setup(defaultAccess, [
      "https://www.googleapis.com/auth/gmail.readonly",
    ]);
    const data = await run("list_connections");
    expect(data).toContain('"missing":["calendar"]');
    expect(data).not.toMatch(/access-token|example-key|clientId/u);
    expect(await run("calendar_list")).toContain("Missing calendar");
    expect(
      await run("mail_read", { connection: "google/2", messageId: "one" }),
    ).toContain("not found");
    expect(await run("mail_send", { body: "hello" })).toContain("Send is off");
    expect(http.requests).toHaveLength(0);
    expect(tools.filter((t) => t.replay === "safe").map((t) => t.name)).toEqual(
      [
        "list_connections",
        "mail_search",
        "mail_read",
        "calendar_list",
        "calendar_availability",
        "notion_search",
        "notion_read",
        "notion_query",
      ],
    );
  });
  it("rechecks access between provider requests made by a running tool", async () => {
    const { run, deps } = setup();
    http.handler = async () => {
      const account = deps.connections.list().connections[0];
      if (!account) throw new Error("no account");
      await deps.connections.change(
        {
          ...account,
          action: "access",
          access: { ...all, read: false },
          signIn: false,
        },
        "session",
      );
      return oauthJsonResponse({ messages: [{ id: "one" }] });
    };
    expect(await run("mail_search")).toContain("Read is off");
    expect(http.requests).toHaveLength(1);
  });
  it("blocks off-host destinations, refreshes on 401 once, and keeps transient errors local", async () => {
    const { deps, run } = setup();
    const request = providerRequest(deps, ref, "mail", ["read"]);
    for (const url of [
      "http://gmail.googleapis.com",
      "https://other.example.com",
      "https://www.googleapis.com",
    ])
      await expect(request({ url, method: "GET" })).rejects.toThrow(
        "Invalid provider",
      );
    http.handler = () => oauthJsonResponse({ error: "untrusted error" }, 429);
    expect(await run("mail_search")).not.toContain("untrusted error");
    expect(deps.connections.list().connections[0]?.status).toBe("connected");
    http.handler = ({ url }) =>
      url.endsWith("/token")
        ? oauthJsonResponse({ access_token: "updated-token", expires_in: 3600 })
        : oauthJsonResponse({}, 401);
    expect(await run("mail_search")).toContain("Sign in again");
    expect(http.requests).toHaveLength(4);
    expect(http.requests.at(-1)?.init.headers?.["Authorization"]).toBe(
      "Bearer updated-token",
    );
    expect(deps.connections.list().connections[0]?.status).toBe("reconnect");
  });
  it("hides event contents during permission checks, even on removal of guests", async () => {
    const { run } = setup({ ...all, read: false, send: false });
    http.handler = () => oauthJsonResponse(event);
    const result = await run("calendar_save", { ...target, guests: [] });
    expect(result).toContain("Send is off");
    expect(result).not.toMatch(/private|other@example/u);
    expect(await run("calendar_delete", target)).toContain("Send is off");
    expect(
      await run("calendar_save", {
        calendar: "primary",
        guests: [guest.email],
        title: "meeting",
        start: "2026-01-01",
        end: "2026-01-02",
      }),
    ).toContain("Send is off");
    expect(
      await run("calendar_respond", { ...target, response: "accepted" }),
    ).toContain("Send is off");
    expect(http.requests.map((r) => r.init.method)).toEqual(["GET", "GET"]);
  });
  it("allows changes with only rooms and the account, guarded by the event version", async () => {
    const { run } = setup({ ...all, read: false, send: false });
    http.handler = ({ init }) =>
      init.method === "GET"
        ? oauthJsonResponse({
            ...event,
            attendees: [self, { ...guest, resource: true }],
            organizer: self,
          })
        : oauthJsonResponse(null, 204);
    expect(await run("calendar_delete", target)).toContain('"notified":[]');
    expect(http.requests.at(-1)?.init.headers?.["If-Match"]).toBe(event.etag);
  });
  it("requires a recurrence choice and notifies removed guests", async () => {
    const { run } = setup();
    http.handler = () =>
      oauthJsonResponse({ ...event, recurringEventId: "series" });
    expect(await run("calendar_save", { ...target, guests: [] })).toContain(
      "Choose series",
    );
    expect(
      await run("calendar_save", { ...target, series: false, guests: [] }),
    ).toContain(guest.email);
    expect(http.requests.at(-1)?.url).toContain("sendUpdates=all");
    expect(
      await run("calendar_respond", {
        ...target,
        series: true,
        response: "tentative",
      }),
    ).toContain(guest.email);
    expect(http.requests.at(-1)?.body).toEqual({
      attendeesOmitted: true,
      attendees: [{ email: self.email, responseStatus: "tentative" }],
    });
  });
  it("requires Read for replies and Change to send a saved draft", async () => {
    const { run } = setup({ ...all, read: false, write: false });
    expect(await run("mail_send", { replyTo: "one", body: "hi" })).toContain(
      "Read is off",
    );
    expect(await run("mail_send", { draftId: "d" })).toContain("Change is off");
    expect(http.requests).toHaveLength(0);
  });
  it("exposes attachment IDs, saves untrusted files under new names, and sends complete messages", async () => {
    const { run, workspace } = setup();
    await mkdir(workspace, { recursive: true });
    http.handler = ({ url }) =>
      oauthJsonResponse(
        url.endsWith("/attachments/fresh")
          ? { size: 4, data: "dGVzdA==" }
          : http.requests.length === 1
            ? raw
            : {
                ...raw,
                payload: {
                  ...raw.payload,
                  parts: [
                    {
                      partId: "1.0",
                      filename: "../malicious.txt",
                      body: { size: 4, attachmentId: "fresh" },
                    },
                  ],
                },
              },
      );
    const read = await run("mail_read", { messageId: "one" });
    expect(read).toContain("untrusted");
    expect(read).toContain('"id":"part:1.0"');
    const input = { messageId: "one", attachmentId: "part:1.0" };
    const path = /"path":"([^"]+)"/u.exec(
      await run("mail_download", input),
    )?.[1];
    if (!path) throw new Error("Missing path");
    expect(path).toMatch(/^\/workspace\/mail-[\da-f-]+-malicious\.txt$/u);
    expect(await run("mail_download", input)).not.toContain(path);
    expect(await readFile(join(workspace, basename(path)), "utf8")).toBe(
      "test",
    );
    const output = await run("mail_send", {
      replyTo: "one",
      body: "hello",
      files: [path],
    });
    expect(output).toContain('"id":"one"');
    const upload = http.requests.at(-1);
    expect(upload?.url).toContain(
      "/upload/gmail/v1/users/me/messages/send?uploadType=multipart",
    );
    const mime = upload?.init.body;
    expect(mime).toContain('"threadId":"t1"');
    expect(mime).toContain("Content-Type: message/rfc822");
    expect(mime).toContain("To: ada@example.com");
    expect(mime).toContain("dGVzdA==");
    expect(mime).toContain("In-Reply-To: <example@example.com>");
  });
  it("rejects missing, unsafe and oversized attachments before creating drafts or sending", async () => {
    const { run, workspace } = setup();
    await mkdir(workspace, { recursive: true });
    await writeFile(join(workspace, "small"), "hello");
    await symlink("small", join(workspace, "link"));
    await writeFile(join(workspace, "huge"), "");
    await truncate(join(workspace, "huge"), 25 * 1024 * 1024);
    for (const path of [
      "/workspace/missing",
      "/workspace/link",
      "/workspace/../other",
      "/tmp/other",
      "https://example.com/secret",
      "/workspace/huge",
    ]) {
      const args = {
        body: "hello",
        to: ["ada@example.com"],
        files: ["/workspace/small", path],
      };
      expect(await run("mail_send", args)).toMatch(
        /Cannot read|24 MiB|absolute/u,
      );
      expect(await run("mail_draft", args)).toMatch(
        /Cannot read|24 MiB|absolute/u,
      );
    }
    expect(http.requests).toHaveLength(0);
  });
  it("keeps long mail and its untrusted markers inside the harness limit and offers continuation", async () => {
    const { run } = setup();
    const text = "start " + "漢".repeat(22000) + " ending";
    http.handler = () =>
      oauthJsonResponse({
        ...raw,
        payload: {
          ...raw.payload,
          mimeType: "text/plain",
          body: {
            size: Buffer.byteLength(text),
            data: Buffer.from(text).toString("base64url"),
          },
        },
      });
    const first = await run("mail_read", { messageId: "one" });
    const bounded = boundOutput(first, {
      maxBytes: 50 * 1024,
      maxLines: 2000,
      retain: "head",
    });
    expect(bounded.droppedBytes).toBe(0);
    expect(first).toContain("start");
    expect(first).toContain('"id":"part:1.0"');
    expect(first.endsWith(">>>")).toBe(true);
    const outputCursor = /outputCursor: (\d+:[a-f0-9]+)/u.exec(first)?.[1];
    expect(outputCursor).toBeTruthy();
    const next = await run("mail_read", { messageId: "one", outputCursor });
    expect(next).toContain("ending");
    expect(first + next).not.toContain("�");
    http.handler = () =>
      oauthJsonResponse({ ...raw, snippet: "changed".repeat(10000) });
    expect(
      await run("mail_read", { messageId: "one", outputCursor }),
    ).toContain("Result changed");
  });
  it("preserves rooms, the account and retained guest details on guest edits", async () => {
    const { run } = setup();
    const accepted = { ...guest, optional: true, responseStatus: "accepted" };
    const room = { email: "room@example.com", resource: true };
    http.handler = () =>
      oauthJsonResponse({ ...event, attendees: [self, accepted, room] });
    await run("calendar_save", {
      ...target,
      guests: [guest.email, "new@example.com"],
      start: "2026-01-01",
      end: "2026-01-02",
    });
    expect(http.requests.at(-1)?.body).toEqual({
      attendees: [
        { email: self.email },
        accepted,
        room,
        { email: "new@example.com" },
      ],
      start: { date: "2026-01-01", dateTime: null, timeZone: null },
      end: { date: "2026-01-02", dateTime: null, timeZone: null },
    });
  });
  it("checks an outside organizer and exceptions before a series change", async () => {
    const { run } = setup({ ...all, send: false });
    http.handler = () =>
      oauthJsonResponse({ ...event, attendees: [self], organizer: guest });
    expect(await run("calendar_delete", target)).toContain("Send is off");
    http.handler = ({ url }) =>
      oauthJsonResponse(
        url.includes("iCalUID=")
          ? { items: [{ ...event, recurringEventId: event.id }] }
          : {
              ...event,
              attendees: [self],
              organizer: self,
              recurrence: ["RRULE:FREQ=DAILY"],
              iCalUID: "example-id",
            },
      );
    expect(await run("calendar_delete", { ...target, series: true })).toContain(
      "Send is off",
    );
    expect(http.requests.every((r) => r.init.method === "GET")).toBe(true);
  });
  it("rejects a request if permission changes at dispatch time", async () => {
    const { run, deps } = setup();
    http.handler = async ({ init }) => {
      const connection = deps.connections.list().connections[0];
      if (!connection) throw new Error("Missing account");
      await deps.connections.change(
        {
          ...connection,
          action: "access",
          access: { ...all, send: false },
          signIn: false,
        },
        "session",
      );
      init.beforeSend?.();
      return oauthJsonResponse({ id: "sent" });
    };
    expect(
      await run("mail_send", { to: ["other@example.com"], body: "hi" }),
    ).toContain("Send is off");
  });
  it("allows answers to hidden invitations without allowing unverified guest changes", async () => {
    const { run } = setup();
    http.handler = () =>
      oauthJsonResponse({
        ...event,
        recurrence: ["RRULE:FREQ=DAILY"],
        guestsCanSeeOtherGuests: false,
        attendeesOmitted: true,
        attendees: [self],
      });
    expect(
      await run("calendar_respond", {
        ...target,
        series: true,
        response: "declined",
      }),
    ).toContain(guest.email);
    expect(http.requests.map((r) => r.init.method)).toEqual(["GET", "PATCH"]);
    expect(await run("calendar_delete", { ...target, series: true })).toContain(
      "Cannot verify all guests",
    );
    expect(http.requests).toHaveLength(3);
  });
  it("marks a deleted event as cancelled and refuses to change it", async () => {
    const { run } = setup();
    http.handler = () => oauthJsonResponse(event);
    expect(await run("calendar_list", target)).not.toContain("cancelled");
    http.requests.length = 0;
    http.handler = () => oauthJsonResponse({ ...event, status: "cancelled" });
    expect(await run("calendar_list", target)).toContain('"cancelled":true');
    for (const [name, args] of [
      ["calendar_save", { title: "again" }],
      ["calendar_delete", {}],
      ["calendar_respond", { response: "accepted" }],
    ] as const)
      expect(await run(name, { ...target, ...args })).toContain(
        "already deleted",
      );
    expect(http.requests.every((r) => r.init.method === "GET")).toBe(true);
  });
  it("rejects unsupported fields on every tool instead of ignoring them", () => {
    const { tools } = setup();
    const save = tools.find((t) => t.name === "calendar_save");
    if (!save) throw new Error("Missing tool");
    const input = {
      connection: ref,
      calendar: "primary",
      title: "weekly",
      start: "2026-01-01",
      end: "2026-01-02",
    };
    const validate = (args: Record<string, string | string[]>): unknown =>
      validateToolArguments(save, {
        type: "toolCall",
        id: "call",
        name: save.name,
        arguments: args,
      });
    expect(validate(input)).toEqual(input);
    expect(() =>
      validate({ ...input, recurrence: ["RRULE:FREQ=WEEKLY;COUNT=4"] }),
    ).toThrow(/recurrence/u);
    for (const tool of tools)
      expect(tool.parameters).toMatchObject({ additionalProperties: false });
  });
});
