import { describe, expect, it } from "vite-plus/test";

import type { MessageDto } from "@/definitions/message.defn";
import type { ThreadSummaryDto } from "@/definitions/thread.defn";

import { marksMainUnread, newestId, timelineItems } from "./chatView";

function message(id: string): MessageDto {
  return {
    id,
    author: "user",
    level: "normal",
    text: id,
    threadId: null,
    clientKey: null,
    files: [],
    createdAt: new Date(0),
  };
}

function thread(id: string, firstMessageId: string | null): ThreadSummaryDto {
  return {
    id,
    title: id,
    archivedAt: null,
    createdAt: new Date(0),
    firstMessageId,
    lastMessageId: firstMessageId,
    lastMessageAt: null,
    messageCount: firstMessageId === null ? 0 : 1,
    unread: false,
  };
}

function shape(items: ReturnType<typeof timelineItems>) {
  return items.map((item) =>
    item.type === "card"
      ? `card:${item.thread.id}`
      : item.messages.map((entry) => entry.id).join(","),
  );
}

describe("timelineItems", () => {
  it("places each card at the first message of its thread", () => {
    const items = timelineItems({
      messages: ["2", "4", "6"].map(message),
      threads: [thread("b", "5"), thread("a", "3"), thread("x", "7")],
      hasOlder: false,
    });

    expect(shape(items)).toEqual(["2", "card:a", "4", "card:b", "6", "card:x"]);
  });

  it("leaves out empty threads and cards above the loaded messages", () => {
    const items = timelineItems({
      messages: ["4", "6"].map(message),
      threads: [thread("old", "1"), thread("empty", null), thread("in", "5")],
      hasOlder: true,
    });

    expect(shape(items)).toEqual(["4", "card:in", "6"]);
  });

  it("shows every card in an empty main thread", () => {
    expect(
      shape(
        timelineItems({
          messages: [],
          threads: [thread("a", "1")],
          hasOlder: false,
        }),
      ),
    ).toEqual(["card:a"]);
  });
});

describe("newestId", () => {
  it("returns the greatest id", () => {
    expect(newestId([null, "2", undefined, "3", "1"])).toBe("3");
    expect(newestId([])).toBeUndefined();
  });
});

describe("marksMainUnread", () => {
  const reply = { author: "assistant" as const, threadId: null };
  const narrowPanel = { panelOpen: true, wide: false };

  it("marks main unread for a main reply while a panel hides main", () => {
    expect(marksMainUnread(reply, narrowPanel)).toBe(true);
  });

  it("does not mark main unread when main is visible", () => {
    expect(marksMainUnread(reply, { panelOpen: false, wide: false })).toBe(
      false,
    );
    expect(marksMainUnread(reply, { panelOpen: true, wide: true })).toBe(false);
  });

  it("ignores thread messages and the user's own messages", () => {
    expect(
      marksMainUnread(
        {
          author: "assistant",
          threadId: "01900001-0000-7000-8000-000000000051",
        },
        narrowPanel,
      ),
    ).toBe(false);
    expect(
      marksMainUnread({ author: "user", threadId: null }, narrowPanel),
    ).toBe(false);
  });
});
