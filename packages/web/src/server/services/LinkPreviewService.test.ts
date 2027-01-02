// @vitest-environment node
import { access } from "node:fs/promises";

import { eq } from "drizzle-orm";
import sharp from "sharp";
import { v7 } from "uuid";
import { afterEach, beforeAll, describe, expect, it, vi } from "vite-plus/test";

import type { ChatSignal, Cradle } from "@/server/cradle";
import { linkPreviewTable } from "@/server/database/linkPreview.schema";
import { messageTable } from "@/server/database/message.schema";
import { messageLinkTable } from "@/server/database/messageLink.schema";
import {
  LINK_PREVIEW_CONCURRENCY,
  LinkPreviewService,
} from "@/server/services/LinkPreviewService";
import { insertMessageLinks } from "@/server/services/LinkService";
import { useTestDependencies } from "@/server/testUtils";
import { WebError } from "@/server/web/errors";
import type { PublicHttp, PublicPage } from "@/server/web/publicHttp";

type Route = () => Promise<PublicPage>;

const routes = new Map<string, Route>();
const http = vi.fn<PublicHttp>((url) => {
  const route = routes.get(url);
  return route === undefined
    ? Promise.reject(new WebError("UPSTREAM_FAILED", "No such page"))
    : route();
});

function page(url: string, head: string): Route {
  return () =>
    Promise.resolve({
      url,
      body: Buffer.from(`<html><head>${head}</head></html>`),
      contentType: "text/html",
      inputTruncated: false,
    });
}

describe("LinkPreviewService", () => {
  const { getContainer, nukeAppState } = useTestDependencies({
    linkPreviewHttp: http,
  });

  beforeAll(() => {
    getContainer().cradle.linkPreview.start();
  });

  afterEach(() => {
    routes.clear();
    http.mockClear();
    nukeAppState();
  });

  function previewRow(url: string) {
    return getContainer()
      .cradle.database.select()
      .from(linkPreviewTable)
      .where(eq(linkPreviewTable.url, url))
      .get();
  }

  function append(text: string, author: "user" | "assistant" = "user") {
    return getContainer().cradle.message.append({
      author,
      level: "normal",
      text,
    });
  }

  it("fetches a preview for new links of both authors and sends a linkPreview event", async () => {
    const { linkPreview, chatEvents, message } = getContainer().cradle;
    const image = await sharp({
      create: { width: 1200, height: 630, channels: 3, background: "#808080" },
    })
      .png()
      .toBuffer();
    routes.set(
      "https://example.com/post",
      page(
        "https://example.com/post",
        `<meta property="og:title" content="A post">
        <meta property="og:description" content="About things">
        <meta property="og:image" content="https://example.com/card.png">`,
      ),
    );
    routes.set("https://example.com/card.png", () =>
      Promise.resolve({
        url: "https://example.com/card.png",
        body: image,
        contentType: "image/png",
        inputTruncated: false,
      }),
    );
    routes.set(
      "https://example.org/",
      page("https://example.org/", "<title>Org</title>"),
    );
    const events: ChatSignal[] = [];
    const unsubscribe = chatEvents.subscribe("chat", (event) => {
      events.push(event);
    });
    try {
      const fromUser = append("Read https://example.com/post#intro please");
      const fromAssistant = append(
        "See [the org](https://example.org)",
        "assistant",
      );
      expect(fromUser.linkCard).toBeNull();
      await linkPreview.idle();

      const row = previewRow("https://example.com/post");
      expect(row).toMatchObject({
        status: "ready",
        title: "A post",
        description: "About things",
        imageWidth: 1200,
        imageHeight: 630,
        attempts: 1,
      });
      await access(linkPreview.imagePath(row?.id ?? ""));
      expect(previewRow("https://example.org/")).toMatchObject({
        status: "ready",
        title: "Org",
        imageWidth: null,
      });

      const previewEvents = events.filter(
        (event) => event.type === "linkPreview",
      );
      expect(previewEvents).toHaveLength(2);
      expect(previewEvents).toContainEqual({
        type: "linkPreview",
        preview: {
          id: row?.id,
          title: "A post",
          description: "About things",
          siteName: "",
          image: { width: 1200, height: 630 },
        },
        messages: [
          {
            id: fromUser.id,
            threadId: null,
            linkCard: {
              url: "https://example.com/post#intro",
              domain: "example.com",
              preview: {
                id: row?.id,
                title: "A post",
                description: "About things",
                siteName: "",
                image: { width: 1200, height: 630 },
              },
            },
          },
        ],
      });

      const listed = message.list({ thread: "main", limit: 10 }).messages;
      expect(
        listed.map((entry) => [entry.id, entry.linkCard?.preview.title]),
      ).toEqual([
        [fromAssistant.id, "Org"],
        [fromUser.id, "A post"],
      ]);
    } finally {
      unsubscribe();
    }
  });

  it("fetches each URL once, at most two at a time", async () => {
    const { linkPreview } = getContainer().cradle;
    let running = 0;
    let most = 0;
    for (const name of ["a", "b", "c", "d"]) {
      const url = `https://${name}.example.com/`;
      routes.set(url, async () => {
        running += 1;
        most = Math.max(most, running);
        await new Promise((resolve) => setTimeout(resolve, 5));
        running -= 1;
        return page(url, `<title>${name}</title>`)();
      });
    }
    append("https://a.example.com https://b.example.com https://c.example.com");
    append("https://a.example.com/ and https://d.example.com");
    await linkPreview.idle();

    expect(http.mock.calls.map(([url]) => url).sort()).toEqual([
      "https://a.example.com/",
      "https://b.example.com/",
      "https://c.example.com/",
      "https://d.example.com/",
    ]);
    expect(most).toBe(LINK_PREVIEW_CONCURRENCY);
  });

  it("does not fetch the app, URLs with credentials or one-time links", async () => {
    const { linkPreview } = getContainer().cradle;
    append(
      "https://test.local/artifacts/a https://me:pw@example.com/ https://example.com/verify?code=1 https://example.com/x?t=Zx81kLq0vB7mN2pR5tW9yC4hJ6sD3fG1",
    );
    await linkPreview.idle();

    expect(http).not.toHaveBeenCalled();
    for (const url of [
      "https://test.local/artifacts/a",
      "https://me:pw@example.com/",
      "https://example.com/verify?code=1",
    ]) {
      expect(previewRow(url)?.status).toBe("none");
    }
  });

  it("keeps the message when a fetch fails, and retries once after an hour", async () => {
    const { linkPreview, database, message } = getContainer().cradle;
    const url = "https://down.example.com/";
    append(`Down: ${url}`);
    await linkPreview.idle();
    expect(previewRow(url)).toMatchObject({ status: "failed", attempts: 1 });
    expect(message.list({ thread: "main", limit: 5 }).messages).toHaveLength(1);
    expect(http).toHaveBeenCalledTimes(1);

    function age(minutes: number) {
      database
        .update(linkPreviewTable)
        .set({ fetchedAt: new Date(Date.now() - minutes * 60_000) })
        .where(eq(linkPreviewTable.url, url))
        .run();
    }
    age(30);
    message.list({ thread: "main", limit: 5 });
    await linkPreview.idle();
    expect(http).toHaveBeenCalledTimes(1);

    age(61);
    message.list({ thread: "main", limit: 5 });
    await linkPreview.idle();
    expect(http).toHaveBeenCalledTimes(2);
    expect(previewRow(url)).toMatchObject({ status: "failed", attempts: 2 });

    age(600);
    message.list({ thread: "main", limit: 5 });
    await linkPreview.idle();
    expect(http).toHaveBeenCalledTimes(2);
  });

  it("logs a message change when a preview is fetched or attached", async () => {
    const { database, linkPreview, message } = getContainer().cradle;
    const url = "https://example.com/post";
    routes.set(url, page(url, "<title>A post</title>"));
    const sent = append(url);
    const beforeFetch = message.revision();
    await linkPreview.idle();

    expect(message.changesAfter(beforeFetch, 10).messages).toMatchObject([
      { id: sent.id, linkCard: { preview: { title: "A post" } } },
    ]);

    database
      .update(messageLinkTable)
      .set({ previewId: null })
      .where(eq(messageLinkTable.messageId, sent.id))
      .run();
    const beforeAttach = message.revision();
    linkPreview.attach([sent.id]);

    expect(message.changesAfter(beforeAttach, 10).messages).toMatchObject([
      { id: sent.id, linkCard: { preview: { title: "A post" } } },
    ]);
    const afterAttach = message.revision();
    linkPreview.attach([sent.id]);
    expect(message.revision()).toBe(afterAttach);
  });

  it("logs a message change when a failed preview is retried", async () => {
    const { database, linkPreview, message } = getContainer().cradle;
    const sent = append("https://example.com/missing");
    await linkPreview.idle();
    database
      .update(linkPreviewTable)
      .set({ fetchedAt: new Date(0) })
      .where(eq(linkPreviewTable.status, "failed"))
      .run();
    const before = message.revision();

    linkPreview.attach([sent.id]);

    expect(message.changesAfter(before, 10).messages).toMatchObject([
      { id: sent.id },
    ]);
    await linkPreview.idle();
  });

  it("does not refetch a ready preview", async () => {
    const { linkPreview } = getContainer().cradle;
    const url = "https://once.example.com/";
    routes.set(url, page(url, "<title>Once</title>"));
    append(url);
    await linkPreview.idle();
    append(`Again ${url}`);
    await linkPreview.idle();
    expect(http).toHaveBeenCalledTimes(1);
  });

  it("fetches backfilled links only when a list shows them", async () => {
    const { linkPreview, database, link } = getContainer().cradle;
    const url = "https://old.example.com/";
    routes.set(url, page(url, '<meta property="og:title" content="Old">'));
    const id = v7();
    database
      .insert(messageTable)
      .values({ id, author: "user", level: "normal", text: url })
      .run();
    insertMessageLinks(database, id, url);
    await linkPreview.idle();
    expect(http).not.toHaveBeenCalled();
    expect(previewRow(url)).toBeUndefined();

    const before = link.list({ scope: "main", limit: 10 }).items;
    expect(before).toMatchObject([{ url, preview: null }]);
    expect(before[0]?.previewId).toEqual(expect.any(String));
    await linkPreview.idle();

    expect(link.list({ scope: "main", limit: 10 }).items).toMatchObject([
      { url, preview: { title: "Old", image: null } },
    ]);
  });

  it("resumes pending previews at start", async () => {
    const { database } = getContainer().cradle;
    const url = "https://pending.example.com/";
    routes.set(url, page(url, "<title>Pending</title>"));
    database
      .insert(linkPreviewTable)
      .values({
        id: v7(),
        url,
        status: "pending",
        title: "",
        description: "",
        siteName: "",
        attempts: 0,
      })
      .run();
    const service = new LinkPreviewService(getContainer().cradle);
    service.start();
    await service.idle();
    await service.stop();
    expect(previewRow(url)?.status).toBe("ready");
  });

  function insertOldMessage(text: string): string {
    const { database } = getContainer().cradle;
    const id = v7();
    database
      .insert(messageTable)
      .values({ id, author: "user", level: "normal", text })
      .run();
    insertMessageLinks(database, id, text);
    return id;
  }

  function cradleWith(overrides: Partial<Cradle>): Cradle {
    const cradle = getContainer().cradle;
    return new Proxy(cradle, {
      get: (target, key: string) =>
        key in overrides
          ? overrides[key as keyof Cradle]
          : target[key as keyof Cradle],
    });
  }

  it("does not start fetches from a history search", async () => {
    const { linkPreview, message } = getContainer().cradle;
    const url = "https://searched.example.com/";
    insertOldMessage(`Searched ${url}`);
    expect(message.search({ text: "Searched", limit: 5 })).toHaveLength(1);
    await linkPreview.idle();
    expect(previewRow(url)).toBeUndefined();
    expect(http).not.toHaveBeenCalled();
  });

  it("sends the card of a later link when the first link has no preview", async () => {
    const { linkPreview, chatEvents } = getContainer().cradle;
    const ready = "https://ready.example.com/";
    const empty = "https://empty.example.com/";
    routes.set(ready, page(ready, "<title>Ready</title>"));
    append(ready);
    await linkPreview.idle();
    let release: () => void = () => undefined;
    routes.set(empty, async () => {
      await new Promise<void>((resolve) => {
        release = resolve;
      });
      return page(empty, "")();
    });
    const events: ChatSignal[] = [];
    const unsubscribe = chatEvents.subscribe("chat", (event) => {
      events.push(event);
    });
    try {
      const both = append(`${empty} then ${ready}`);
      expect(both.linkCard).toBeNull();
      await vi.waitFor(() => {
        expect(http).toHaveBeenCalledWith(empty, expect.anything());
      });
      release();
      await linkPreview.idle();
      expect(previewRow(empty)?.status).toBe("none");
      expect(events).toContainEqual(
        expect.objectContaining({
          type: "linkPreview",
          preview: expect.objectContaining({ title: "Ready" }) as unknown,
          messages: [expect.objectContaining({ id: both.id }) as unknown],
        }),
      );
    } finally {
      unsubscribe();
    }
  });

  it("neither fetches nor queues when link previews are off", async () => {
    const config = {
      ...getContainer().cradle.config,
      linkPreviews: { enabled: false },
    };
    const service = new LinkPreviewService(cradleWith({ config }));
    const url = "https://off.example.com/";
    routes.set(url, page(url, "<title>Off</title>"));
    const id = insertOldMessage(url);
    service.attach([id]);
    service.start();
    await service.idle();
    expect(previewRow(url)?.status).toBe("pending");
    expect(http).not.toHaveBeenCalled();
    await service.stop();
  });

  it("leaves a stopped fetch pending and fetches it at the next start", async () => {
    const url = "https://stop.example.com/";
    const slow = vi.fn<PublicHttp>(
      (_url, options) =>
        new Promise((_resolve, reject) => {
          options?.signal?.addEventListener("abort", () => {
            reject(new Error("aborted"));
          });
        }),
    );
    const first = new LinkPreviewService(cradleWith({ linkPreviewHttp: slow }));
    first.start();
    first.attach([insertOldMessage(url)]);
    await vi.waitFor(() => {
      expect(slow).toHaveBeenCalled();
    });
    await first.stop();
    expect(previewRow(url)).toMatchObject({ status: "pending", attempts: 0 });

    routes.set(url, page(url, "<title>Again</title>"));
    const second = new LinkPreviewService(getContainer().cradle);
    second.start();
    await second.idle();
    await second.stop();
    expect(previewRow(url)).toMatchObject({ status: "ready", title: "Again" });
  });
});
