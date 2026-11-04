// @vitest-environment node

import { asc, eq } from "drizzle-orm";
import { v7 } from "uuid";
import { afterEach, describe, expect, it } from "vite-plus/test";

import { messageTable } from "@/server/database/message.schema";
import {
  messageLinkBackfillTable,
  messageLinkTable,
} from "@/server/database/messageLink.schema";
import {
  LINK_BACKFILL_BATCH_SIZE,
  LinkService,
} from "@/server/services/LinkService";
import { useTestDependencies } from "@/server/testUtils";

describe("LinkService", () => {
  const { getContainer, nukeAppState } = useTestDependencies();

  afterEach(() => {
    nukeAppState();
  });

  function storedLinks(messageId?: string) {
    const { database } = getContainer().cradle;
    return database
      .select({
        messageId: messageLinkTable.messageId,
        position: messageLinkTable.position,
        url: messageLinkTable.url,
        title: messageLinkTable.title,
      })
      .from(messageLinkTable)
      .where(
        messageId === undefined
          ? undefined
          : eq(messageLinkTable.messageId, messageId),
      )
      .orderBy(asc(messageLinkTable.messageId), asc(messageLinkTable.position))
      .all();
  }

  function insertOldMessage(text: string) {
    const id = v7();
    getContainer()
      .cradle.database.insert(messageTable)
      .values({ id, author: "user", level: "normal", text })
      .run();
    return id;
  }

  it("stores the links of new messages from both authors", () => {
    const { message } = getContainer().cradle;
    const fromUser = message.append({
      author: "user",
      level: "normal",
      text: "Look at https://example.com/a and [docs](https://docs.example.org)",
    });
    const fromAssistant = message.append({
      author: "assistant",
      level: "normal",
      text: "Here: <https://example.net/b>",
    });

    expect(storedLinks(fromUser.id)).toEqual([
      {
        messageId: fromUser.id,
        position: 0,
        url: "https://example.com/a",
        title: null,
      },
      {
        messageId: fromUser.id,
        position: 1,
        url: "https://docs.example.org/",
        title: "docs",
      },
    ]);
    expect(storedLinks(fromAssistant.id)).toMatchObject([
      { url: "https://example.net/b" },
    ]);
  });

  it("backfills older messages in batches once", async () => {
    const { link, database } = getContainer().cradle;
    const ids = Array.from(
      { length: LINK_BACKFILL_BATCH_SIZE + 2 },
      (_, index) =>
        insertOldMessage(
          index % 2 === 0
            ? `Link https://example.com/${String(index)}`
            : "Plain",
        ),
    );
    const live = getContainer().cradle.message.append({
      author: "user",
      level: "normal",
      text: "Live https://example.com/live",
    });

    await link.backfill();

    const links = storedLinks();
    expect(links).toHaveLength(LINK_BACKFILL_BATCH_SIZE / 2 + 1 + 1);
    expect(storedLinks(ids[0])).toMatchObject([
      { url: "https://example.com/0" },
    ]);
    expect(storedLinks(live.id)).toHaveLength(1);
    expect(
      database.select().from(messageLinkBackfillTable).get(),
    ).toMatchObject({ cursor: live.id, completedAt: expect.any(Date) as Date });

    const later = insertOldMessage("Later https://example.com/later");
    await new LinkService(getContainer().cradle).backfill();
    expect(storedLinks(later)).toEqual([]);
  });

  it("lists links newest first with filters and paging", () => {
    const { message, thread, link, database } = getContainer().cradle;
    const trip = thread.create({ title: "Trip" });
    const first = message.append({
      author: "user",
      level: "normal",
      text: "[Recipes](https://example.com/recipes) https://example.com/x",
    });
    const second = message.append({
      author: "assistant",
      level: "normal",
      text: "https://garden.example.org",
      thread: trip.id,
    });
    const third = message.append({
      author: "assistant",
      level: "normal",
      text: "https://example.com/news",
    });
    database
      .update(messageTable)
      .set({ createdAt: new Date("2025-01-10T12:00:00Z") })
      .where(eq(messageTable.id, first.id))
      .run();

    function urls(query: Parameters<typeof link.list>[0]) {
      return link.list(query).items.map((item) => item.url);
    }

    expect(urls({ scope: "main", limit: 50 })).toEqual([
      "https://example.com/news",
      "https://example.com/x",
      "https://example.com/recipes",
    ]);
    expect(urls({ scope: "all", limit: 50 })).toHaveLength(4);
    expect(urls({ scope: trip.id, limit: 50 })).toEqual([
      "https://garden.example.org/",
    ]);
    expect(urls({ scope: "all", author: "assistant", limit: 50 })).toEqual([
      "https://example.com/news",
      "https://garden.example.org/",
    ]);
    expect(
      urls({
        scope: "all",
        from: new Date("2025-01-01T00:00:00Z"),
        to: new Date("2025-02-01T00:00:00Z"),
        limit: 50,
      }),
    ).toEqual(["https://example.com/x", "https://example.com/recipes"]);
    expect(urls({ scope: "all", query: "recipes", limit: 50 })).toEqual([
      "https://example.com/recipes",
    ]);
    expect(urls({ scope: "all", query: "garden", limit: 50 })).toEqual([
      "https://garden.example.org/",
    ]);
    expect(urls({ scope: "all", query: "nothing-matches", limit: 50 })).toEqual(
      [],
    );

    const page = link.list({ scope: "main", limit: 2 });
    expect(page).toMatchObject({ hasMore: true, total: 3 });
    expect(page.items[0]).toMatchObject({
      messageId: third.id,
      threadId: null,
      author: "assistant",
      domain: "example.com",
      title: null,
    });
    const older = link.list({
      scope: "main",
      before: page.items.at(-1)?.id,
      limit: 2,
    });
    expect(older.items.map((item) => item.url)).toEqual([
      "https://example.com/recipes",
    ]);
    expect(older).toMatchObject({ hasMore: false, total: null });
    expect(second.threadId).toBe(trip.id);
  });
});
