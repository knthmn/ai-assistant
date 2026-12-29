import { createHmac, randomUUID } from "node:crypto";

import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import type { ToolExecutionApi } from "@earendil-works/pi-durable";
import {
  afterEach,
  beforeEach,
  describe,
  it,
  expect,
  vi,
} from "vite-plus/test";

import { defaultAccess } from "@/definitions/connection.defn";
import type { NotionWatchEvent } from "@/definitions/watch.defn";
import { createWatchExtension } from "@/server/agent/watchExtension";
import {
  notionSubscriptionTable,
  watchEventTable,
} from "@/server/database/watch.schema";
import { oauthJsonResponse } from "@/server/oauth/fakeOAuthServer";
import { OAuthTestHttp } from "@/server/oauth/oauthLifecycleTestUtils";
import { WatchDeliveryService } from "@/server/services/WatchDeliveryService";
import { useTestDependencies } from "@/server/testUtils";
import { notionPushResponse } from "@/server/watches/notionPushResponse";
import { upgradeWatchFolders } from "@/server/watches/store";
import {
  FakeGmail,
  seedGoogleConnection,
} from "@/server/watches/watchTestUtils";

const verificationToken = "example-verification-value";
const page = randomUUID();
const other = randomUUID();
const commentId = randomUUID();
const discussionId = randomUUID();
const bot = {
  id: "bot-a",
  type: "bot",
  name: "Planning",
  bot: { owner: { type: "workspace" }, workspace_name: "Example" },
};
const parent = { type: "page", id: page };
const comment = {
  object: "comment",
  id: commentId,
  parent: { type: "page_id", page_id: page },
  discussion_id: discussionId,
  rich_text: [{ plain_text: "Check status" }],
};
const create = {
  name: "Launch",
  instruction: "Find the decisions.",
  page,
  event: "notion.comment" as const,
};
function notification() {
  return {
    id: randomUUID(),
    timestamp: new Date().toISOString(),
    authors: [{ id: randomUUID(), type: "person" }],
    type: "comment.created",
    entity: { id: commentId, type: "comment" },
    data: { page_id: page, discussion_id: discussionId, parent },
  };
}
function edit(id: string = page) {
  return {
    ...notification(),
    type: "page.properties_updated",
    entity: { id, type: "page" },
    data: { updated_properties: ["title"] },
  };
}
const verify = JSON.stringify({ verification_token: verificationToken });
function sign(text: string) {
  return `sha256=${createHmac("sha256", verificationToken).update(text).digest("hex")}`;
}

describe("Notion watches", () => {
  const http = new OAuthTestHttp();
  const { getContainer, nukeAppState, agentSubmissions } = useTestDependencies({
    oauthHttp: async (url, init) => {
      await onSend?.();
      init.beforeSend?.();
      return http.http(url, init);
    },
  });
  const deps = () => getContainer().cradle;
  const push = () => deps().notionPush;
  let onSend: (() => Promise<void>) | undefined;
  let connectionId: string;
  let address: string;
  let title: string;
  let pageStatus: number;
  let commentStatus: number;
  const current = () => push().setup(connectionId)._unsafeUnwrap();
  const pending = () =>
    deps()
      .database.select()
      .from(watchEventTable)
      .all()
      .filter((row) => !row.deliveredAt);
  const change = (action: "start" | "enable" | "reset", watchCount = 0) =>
    push().change({
      connectionId,
      revision: current().revision,
      action,
      watchCount,
    });
  function start() {
    const setup = change("start")._unsafeUnwrap();
    expect(setup.endpoint).toMatch(
      /^https:\/\/test\.local\/api\/webhooks\/notion\/[\w-]{43}$/u,
    );
    address = setup.endpoint?.split("/").at(-1) ?? "";
  }
  const receive = (text: string, signature: string | null = sign(text)) =>
    push().receive(address, Buffer.from(text), signature);
  function enable() {
    start();
    expect(receive(verify, null)).toBe(200);
    expect(change("enable").isOk()).toBe(true);
  }
  const add = async (
    event: NotionWatchEvent = "notion.comment",
    target: string = page,
  ) =>
    (
      await deps().watch.create("notion/1", { ...create, event, page: target })
    )._unsafeUnwrap();
  const settle = async () => {
    await deps().watchDelivery.whenIdle();
  };
  const deliver = async () => {
    deps().watchDelivery.notify();
    await settle();
  };
  const busy = () =>
    vi
      .spyOn(deps().agent, "state")
      .mockReturnValue({ ...deps().agent.state(), working: true });
  const changeConnection = (action: Record<string, unknown>) =>
    deps().connections.change(
      {
        id: connectionId,
        revision: deps().connections.list().connections[0]?.revision,
        ...action,
      } as never,
      "session",
    );
  const read = (value: boolean) =>
    changeConnection({
      action: "access",
      access: { ...defaultAccess, read: value },
      signIn: false,
    });
  beforeEach(async () => {
    title = "Checklist";
    pageStatus = 200;
    commentStatus = 200;
    http.handler = ({ url }) => {
      const path = new URL(url).pathname;
      if (path.endsWith("/users/me")) return oauthJsonResponse(bot);
      if (path.includes("/pages/"))
        return oauthJsonResponse(
          {
            object: "page",
            id: path.split("/").at(-1),
            properties: {
              Name: {
                type: "title",
                id: "title",
                title: [{ plain_text: title }],
              },
            },
          },
          pageStatus,
        );
      if (path.endsWith("/comments"))
        return oauthJsonResponse({ results: [] }, commentStatus);
      if (path.endsWith(commentId))
        return oauthJsonResponse(comment, commentStatus);
      throw new Error("Unexpected provider request");
    };
    const connected = await deps().connections.change(
      {
        action: "connect",
        provider: "notion",
        token: "example-token",
        access: defaultAccess,
      },
      "session",
    );
    expect(connected.isOk()).toBe(true);
    connectionId = deps().connections.list().connections[0]?.id ?? "";
    await deps().assistant.start();
    http.requests.length = 0;
  });
  afterEach(async () => {
    onSend = undefined;
    vi.restoreAllMocks();
    await settle();
    await deps().watchCheck.whenIdle();
    nukeAppState();
    agentSubmissions.length = 0;
  });

  it("pairs once on a random route, exposes the token only before confirmation and stores both values encrypted", async () => {
    start();
    const initial = current();
    const post = (body: string) =>
      notionPushResponse(
        new Request(String(initial.endpoint), { method: "POST", body }),
        address,
        push(),
      );
    expect((await post("x".repeat(1024 * 1024 + 1))).status).toBe(413);
    expect((await post(verify)).status).toBe(200);
    expect(receive(verify, null)).toBe(401);
    const revision = current().revision;
    expect(push().copy({ connectionId, revision })._unsafeUnwrap().token).toBe(
      verificationToken,
    );
    const stored = JSON.stringify(
      deps().database.select().from(notionSubscriptionTable).all(),
    );
    expect(stored).not.toContain(verificationToken);
    expect(stored).not.toContain(address);
    expect(receive(JSON.stringify(notification()))).toBe(401);
    expect(change("enable")._unsafeUnwrap()).toMatchObject({
      state: "enabled",
      endpoint: null,
    });
    expect(
      push().copy({ connectionId, revision: current().revision }).isErr(),
    ).toBe(true);
    expect(receive(verify, null)).toBe(401);
    expect(http.requests).toHaveLength(0);
  });
  it("accepts signed verification once and requires the confirmed token for later events", async () => {
    start();
    const endpoint = String(current().endpoint);
    const post = (body: string, signature: string | null) =>
      notionPushResponse(
        new Request(endpoint, {
          method: "POST",
          body,
          headers: signature ? { "X-Notion-Signature": signature } : {},
        }),
        address,
        push(),
      );
    expect((await post(verify, sign(verify))).status).toBe(200);
    expect(current().state).toBe("received");
    expect((await post(verify, sign(verify))).status).toBe(401);
    change("enable")._unsafeUnwrap();
    await add();
    const text = JSON.stringify(notification());
    expect((await post(text, null)).status).toBe(401);
    expect((await post(text, sign(verify))).status).toBe(401);
    expect(current().lastNotificationAt).toBeNull();
    expect((await post(text, sign(text))).status).toBe(200);
    await settle();
    expect(agentSubmissions).toHaveLength(1);
  });
  it("expires unconfirmed setup and replaces the address", () => {
    start();
    const old = address;
    expect(receive(verify, null)).toBe(200);
    const revision = current().revision;
    const now = Date.now();
    vi.spyOn(Date, "now").mockReturnValue(now + 15 * 60 * 1000);
    expect(current().state).toBe("expired");
    expect(change("enable").isErr()).toBe(true);
    expect(push().copy({ connectionId, revision }).isErr()).toBe(true);
    start();
    expect(address).not.toBe(old);
    expect(push().receive(old, Buffer.from(verify), null)).toBe(404);
  });
  it("requires setup, readable page and comment permissions, rejects mixed filters and event changes", async () => {
    const save = () => deps().watch.create("notion/1", create);
    expect((await save()).isErr()).toBe(true);
    expect(http.requests).toHaveLength(0);
    enable();
    pageStatus = 404;
    expect((await save())._unsafeUnwrapErr()).toHaveProperty(
      "data.message",
      expect.stringContaining("share"),
    );
    pageStatus = 200;
    commentStatus = 403;
    expect((await save())._unsafeUnwrapErr()).toHaveProperty(
      "data.message",
      expect.stringContaining("Read comments"),
    );
    const watch = await add("notion.edit");
    expect(
      (
        await deps().watch.update(watch.id, { event: "notion.comment" })
      ).isErr(),
    ).toBe(true);
    expect(
      (await deps().watch.update(watch.id, { from: ["example.com"] })).isErr(),
    ).toBe(true);
    expect(
      (await deps().watch.update(watch.id, { folders: ["Inbox"] })).isErr(),
    ).toBe(true);
    expect(deps().watch.list().sources).toEqual([]);
  });
  it("verifies original bytes before reads, ignores bots, unrelated pages, stale times and retries", async () => {
    enable();
    await add();
    await add();
    await add("notion.edit");
    http.requests.length = 0;
    const event = notification();
    const text = JSON.stringify(event, null, 2);
    expect(receive(text, sign(JSON.stringify(event)))).toBe(401);
    expect(receive(text, null)).toBe(401);
    expect(current().lastNotificationAt).toBeNull();
    for (const ignored of [
      edit(other),
      { ...event, timestamp: new Date(0).toISOString() },
      { ...event, authors: [{ id: randomUUID(), type: "bot" }] },
    ])
      expect(receive(JSON.stringify(ignored))).toBe(200);
    expect(current().lastNotificationAt).toBeInstanceOf(Date);
    expect(http.requests).toHaveLength(0);
    const response = await notionPushResponse(
      new Request("https://test.local/", {
        method: "POST",
        body: text,
        headers: { "X-Notion-Signature": sign(text) },
      }),
      address,
      push(),
    );
    expect(response.status).toBe(200);
    expect(receive(text)).toBe(200);
    await settle();
    expect(agentSubmissions).toHaveLength(2);
    expect(agentSubmissions[0]?.content).toMatch(
      /Instruction: Find the decisions\.\n[^]*<<<untrusted [^]*connection: notion\/1 \(Example\)[^]*preview: Check status\nuntrusted /u,
    );
    expect(receive(text)).toBe(200);
    await settle();
    expect(agentSubmissions).toHaveLength(2);
  });
  it("stores separate events while busy and reads latest content with the original instruction", async () => {
    enable();
    const watch = await add("notion.edit");
    const state = busy();
    receive(JSON.stringify(edit()));
    receive(
      JSON.stringify({
        ...edit(),
        type: "page.content_updated",
        data: { updated_blocks: [] },
      }),
    );
    await settle();
    expect(pending()).toHaveLength(2);
    expect(agentSubmissions).toHaveLength(0);
    await deps().watch.update(watch.id, {
      name: "Next",
      instruction: "New instruction",
    });
    title = "New title";
    state.mockRestore();
    await deliver();
    expect(agentSubmissions).toHaveLength(2);
    expect(agentSubmissions[0]?.content).toContain("Find the decisions.");
    expect(agentSubmissions[0]?.content).toContain("New title");
    expect(pending()).toEqual([]);
  });
  it("drops matches on page change or deletion, retains setup until disconnect", async () => {
    enable();
    const watch = await add("notion.edit");
    const state = busy();
    receive(JSON.stringify(edit()));
    await settle();
    await deps().watch.update(watch.id, { page: other });
    expect(pending()).toEqual([]);
    receive(JSON.stringify(edit(other)));
    await settle();
    expect(pending()).toHaveLength(1);
    await deps().watch.delete(watch.id);
    state.mockRestore();
    await deliver();
    expect(pending()).toEqual([]);
    expect(current().state).toBe("enabled");
    await add();
    expect((await changeConnection({ action: "disconnect" })).isErr()).toBe(
      true,
    );
    expect(
      (await changeConnection({ action: "disconnect", watchCount: 1 })).isOk(),
    ).toBe(true);
    expect(receive(verify, null)).toBe(404);
  });
  it("drops pending events when Read is off, after reset, or when Notion rejects the token", async () => {
    enable();
    await add();
    const state = busy();
    receive(JSON.stringify(notification()));
    await settle();
    await read(false);
    expect(pending()).toEqual([]);
    expect(deps().watch.list().watches[0]?.problem).toBe("read");
    await read(true);
    receive(JSON.stringify(notification()));
    await settle();
    expect(pending()).toHaveLength(1);
    expect(change("reset").isErr()).toBe(true);
    change("reset", 1)._unsafeUnwrap();
    expect(pending()).toEqual([]);
    expect(receive(verify, null)).toBe(404);
    enable();
    state.mockRestore();
    pageStatus = 401;
    receive(JSON.stringify(notification()));
    await settle();
    expect(pending()).toEqual([]);
    expect(deps().watch.list().watches[0]?.problem).toBe("signin");
    const tool = createWatchExtension({ watch: deps().watch }).tools?.[0];
    const listed = await tool?.execute(
      { action: "list" },
      {} as ToolExecutionApi,
      BACKGROUND_CONTEXT,
    );
    expect(JSON.stringify(listed?.output)).toContain(
      "replace the Notion token",
    );
    await changeConnection({ action: "token", token: "replacement-token" });
    expect(deps().watch.list().watches[0]?.problem).toBeNull();
    expect(agentSubmissions).toHaveLength(0);
  });
  it("skips missing comments, pauses affected watches and validates Retry", async () => {
    enable();
    const watch = await add();
    await add("notion.edit");
    await add("notion.edit", other);
    commentStatus = 404;
    receive(JSON.stringify(notification()));
    await settle();
    const problem = () =>
      deps()
        .watch.list()
        .watches.find((item) => item.id === watch.id)?.problem;
    expect(problem()).toBeNull();
    commentStatus = 403;
    receive(JSON.stringify(notification()));
    await settle();
    expect(problem()).toBe("comments");
    expect((await deps().watch.retryNotion(watch.id)).isErr()).toBe(true);
    commentStatus = 200;
    expect((await deps().watch.retryNotion(watch.id)).isOk()).toBe(true);
    pageStatus = 404;
    receive(JSON.stringify(edit()));
    await settle();
    expect(
      deps()
        .watch.list()
        .watches.filter((item) => item.problem === "page"),
    ).toHaveLength(2);
    expect(agentSubmissions).toHaveLength(0);
  });
  it("does not backfill delayed notifications from before creation, page changes or resumption", async () => {
    enable();
    const prior = () => new Date().toISOString();
    const tick = () => new Promise((resolve) => setTimeout(resolve, 3));
    const started = prior();
    await tick();
    const watch = await add("notion.edit");
    const delayed = async (id: string, timestamp: string) => {
      http.requests.length = 0;
      expect(receive(JSON.stringify({ ...edit(id), timestamp }))).toBe(200);
      await settle();
      expect(pending()).toEqual([]);
      expect(http.requests).toEqual([]);
      expect(agentSubmissions).toEqual([]);
    };
    await delayed(page, started);
    const moved = prior();
    await tick();
    await deps().watch.update(watch.id, { page: other });
    await delayed(other, moved);
    await read(false);
    const paused = prior();
    await tick();
    await read(true);
    await delayed(other, paused);
    receive(JSON.stringify(edit(other)));
    await settle();
    expect(agentSubmissions).toHaveLength(1);
  });
  it("preserves page watches during folder upgrades and delivers from remaining mail folders while a page read waits", async () => {
    enable();
    const pageWatch = await add();
    const google = seedGoogleConnection(deps());
    const gmail = new FakeGmail();
    const started = Promise.withResolvers<undefined>();
    const done = Promise.withResolvers<undefined>();
    const reply = http.handler;
    http.handler = async (request) => {
      if (!request.url.startsWith("https://api.notion.com/"))
        return gmail.handler(request);
      started.resolve(undefined);
      await done.promise;
      return reply(request);
    };
    const mailWatch = (
      await deps().watch.create("google/1", {
        name: "Mail",
        instruction: "Read it.",
        folders: ["Travel", "Inbox"],
      })
    )._unsafeUnwrap();
    await deps().watchCheck.whenIdle();
    upgradeWatchFolders(deps().database);
    expect(
      deps()
        .watch.list()
        .watches.find((w) => w.id === pageWatch.id)?.filters,
    ).toEqual(pageWatch.filters);
    gmail.labels = gmail.labels.filter((label) => label.id !== "Label_1");
    receive(JSON.stringify(notification()));
    try {
      await started.promise;
      gmail.receive();
      deps().watchCheck.request(google);
      await deps().watchCheck.whenIdle();
      await vi.waitFor(() => {
        expect(agentSubmissions[0]?.content).toContain("New mail");
      });
    } finally {
      done.resolve(undefined);
    }
    await settle();
    expect(agentSubmissions).toHaveLength(2);
    expect(agentSubmissions[1]?.content).toContain(pageWatch.id);
    const watches = deps().watch.list().watches;
    expect(watches.find((watch) => watch.id === pageWatch.id)).toMatchObject({
      filters: pageWatch.filters,
      problem: null,
    });
    expect(watches.find((watch) => watch.id === mailWatch.id)).toMatchObject({
      filters: {
        folders: [{ name: "Travel", missing: true }, { name: "Inbox" }],
      },
      problem: "folder",
    });
  });
  it("checks the match immediately before sending a provider request", async () => {
    enable();
    const watch = await add();
    http.requests.length = 0;
    const sending = vi.fn(async () => {
      await deps().watch.delete(watch.id);
    });
    onSend = sending;
    receive(JSON.stringify(notification()));
    await settle();
    expect(sending).toHaveBeenCalledOnce();
    expect(pending()).toEqual([]);
    expect(http.requests).toEqual([]);
    expect(agentSubmissions).toEqual([]);
  });
  it("does not block healthy pages on a resource failure", async () => {
    enable();
    await add("notion.edit");
    const healthy = await add("notion.edit", other);
    const reply = http.handler;
    http.handler = (request) =>
      request.url.endsWith(page) ? oauthJsonResponse({}, 500) : reply(request);
    receive(JSON.stringify(edit()));
    receive(JSON.stringify(edit(other)));
    await settle();
    expect(agentSubmissions).toHaveLength(1);
    expect(agentSubmissions[0]?.content).toContain(healthy.id);
    expect(pending()).toHaveLength(1);
    vi.spyOn(Date, "now").mockReturnValue(Date.now() + 60_001);
    receive(JSON.stringify(edit(other)));
    await settle();
    expect(agentSubmissions).toHaveLength(2);
    expect(pending()).toHaveLength(1);
  });
  it("keeps the provider cooldown separate from each event’s expiry", async () => {
    enable();
    await add();
    const reply = http.handler;
    const now = Date.now();
    const clock = vi.spyOn(Date, "now").mockReturnValue(now);
    pageStatus = 500;
    receive(JSON.stringify(notification()));
    await settle();
    const later = now + 86_400_000 - 2_000;
    clock.mockReturnValue(later);
    pageStatus = 200;
    http.handler = () => oauthJsonResponse({}, 429, { "retry-after": "600" });
    receive(JSON.stringify(notification()));
    await settle();
    expect(
      pending()
        .map((item) => item.retryAt?.getTime() ?? 0)
        .sort((a, b) => a - b),
    ).toEqual([later + 2_000, later + 600_000]);
    http.requests.length = 0;
    http.handler = reply;
    clock.mockReturnValue(later + 2_001);
    await deliver();
    expect(pending()).toHaveLength(1);
    expect(http.requests).toHaveLength(0);
    expect(deps().watch.list().watches[0]?.problem).toBe("missed");
    receive(JSON.stringify(notification()));
    await settle();
    expect(http.requests).toHaveLength(0);
    clock.mockReturnValue(later + 600_001);
    await deliver();
    expect(agentSubmissions).toHaveLength(2);
  });
  it("defers rate limits without blocking the queue or reading after deletion", async () => {
    enable();
    const watch = await add();
    http.requests.length = 0;
    http.handler = () => oauthJsonResponse({}, 429, { "retry-after": "1" });
    receive(JSON.stringify(notification()));
    receive(JSON.stringify(notification()));
    await settle();
    expect(http.requests).toHaveLength(1);
    expect(pending()).toHaveLength(2);
    await deps().watch.delete(watch.id);
    vi.spyOn(Date, "now").mockReturnValue(Date.now() + 60_001);
    await deliver();
    expect(http.requests).toHaveLength(1);
    expect(pending()).toEqual([]);
    expect(agentSubmissions).toEqual([]);
  });
  it("rechecks a saved match after restarting delivery and after a busy race", async () => {
    enable();
    await add();
    const state = busy();
    receive(JSON.stringify(notification()));
    await settle();
    state.mockRestore();
    const restarted = new WatchDeliveryService(deps());
    const settings = deps().agent.state();
    const wait = vi.spyOn(deps().agent, "state");
    const reply = http.handler;
    http.handler = (request) => {
      if (request.url.endsWith(commentId))
        wait.mockReturnValue({ ...settings, working: true });
      return reply(request);
    };
    restarted.notify();
    await restarted.whenIdle();
    expect(pending()).toHaveLength(1);
    expect(agentSubmissions).toEqual([]);
    wait.mockRestore();
    http.handler = reply;
    title = "Rechecked after waiting";
    restarted.notify();
    await restarted.whenIdle();
    await restarted.stop();
    expect(agentSubmissions).toHaveLength(1);
    expect(agentSubmissions[0]?.content).toContain(title);
  });
  it("stops reading when setup is reset during a page lookup", async () => {
    enable();
    await add();
    http.requests.length = 0;
    const reply = http.handler;
    http.handler = (request) => {
      change("reset", 1)._unsafeUnwrap();
      return reply(request);
    };
    receive(JSON.stringify(notification()));
    await settle();
    expect(pending()).toHaveLength(0);
    expect(agentSubmissions).toEqual([]);
    expect(http.requests).toHaveLength(1);
  });
  it("resumes a failed lookup without losing separate events", async () => {
    enable();
    await add();
    pageStatus = 409;
    receive(JSON.stringify(notification()));
    await settle();
    pageStatus = 200;
    receive(JSON.stringify(notification()));
    await settle();
    expect(agentSubmissions).toHaveLength(1);
    expect(pending()).toHaveLength(1);
    vi.spyOn(Date, "now").mockReturnValue(Date.now() + 60_001);
    await deliver();
    expect(agentSubmissions).toHaveLength(2);
    expect(pending()).toEqual([]);
  });
  it("retries a temporary error and warns without a wake after a day", async () => {
    enable();
    const watch = await add();
    pageStatus = 409;
    receive(JSON.stringify(notification()));
    await settle();
    expect(pending()).toHaveLength(1);
    const now = Date.now();
    const clock = vi.spyOn(Date, "now").mockReturnValue(now + 86_400_001);
    await deliver();
    expect(pending()).toEqual([]);
    expect(deps().watch.list().watches[0]?.problem).toBe("missed");
    expect(agentSubmissions).toHaveLength(0);
    deps().watch.dismissNotion(watch.id);
    expect(deps().watch.list().watches[0]?.problem).toBeNull();
    clock.mockRestore();
  });
});
