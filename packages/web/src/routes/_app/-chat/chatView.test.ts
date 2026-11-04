import { setupI18n } from "@lingui/core";
import { describe, expect, it } from "vite-plus/test";

import type { MessageDto } from "@/definitions/message.defn";
import type { ThreadSummaryDto } from "@/definitions/thread.defn";

import { dayLabel, newestId, timelineItems } from "./chatView";

const UTC = "UTC";
const SYDNEY = "Australia/Sydney";

function message(
  id: string,
  options: { author?: MessageDto["author"]; at?: string } = {},
): MessageDto {
  return {
    id,
    author: options.author ?? "user",
    level: "normal",
    text: id,
    threadId: null,
    clientKey: null,
    files: [],
    linkCard: null,
    replyTo: null,
    createdAt: new Date(options.at ?? "2026-03-02T00:00:00Z"),
    readAt: null,
    editedAt: null,
  };
}

function reply(id: string, at?: string) {
  return message(
    id,
    at === undefined ? { author: "assistant" } : { author: "assistant", at },
  );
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
    readUpToId: null,
  };
}

function shape(items: ReturnType<typeof timelineItems>) {
  return items.flatMap((item) => {
    if (item.type === "card") return [`card:${item.thread.id}`];
    if (item.type === "day") return [`day:${item.day}`];
    if (item.type === "unread") return ["unread"];
    return [item.messages.map((entry) => entry.id).join(",")];
  });
}

function withoutDays(items: ReturnType<typeof timelineItems>) {
  return shape(items).filter((entry) => !entry.startsWith("day:"));
}

describe("timelineItems", () => {
  it("places each card at the first message of its thread", () => {
    const items = timelineItems({
      messages: ["2", "4", "6"].map((id) => message(id)),
      threads: [thread("b", "5"), thread("a", "3"), thread("x", "7")],
      hasOlder: false,
      timeZone: UTC,
    });

    expect(shape(items)).toEqual([
      "day:2026-03-02",
      "2",
      "card:a",
      "4",
      "card:b",
      "6",
      "card:x",
    ]);
  });

  it("leaves out empty threads and cards above the loaded messages", () => {
    const items = timelineItems({
      messages: ["4", "6"].map((id) => message(id)),
      threads: [thread("old", "1"), thread("empty", null), thread("in", "5")],
      hasOlder: true,
      timeZone: UTC,
    });

    expect(withoutDays(items)).toEqual(["4", "card:in", "6"]);
  });

  it("shows every card in an empty main thread", () => {
    expect(
      shape(
        timelineItems({
          messages: [],
          threads: [thread("a", "1")],
          hasOlder: false,
          timeZone: UTC,
        }),
      ),
    ).toEqual(["card:a"]);
  });
});

describe("timelineItems day dividers", () => {
  const messages = [
    message("1", { at: "2026-03-01T12:59:00Z" }),
    message("2", { at: "2026-03-01T13:01:00Z" }),
    message("3", { at: "2026-03-01T23:59:00Z" }),
    message("4", { at: "2026-03-02T00:01:00Z" }),
  ];

  it("splits messages at local midnight in UTC", () => {
    expect(
      shape(
        timelineItems({
          messages,
          threads: [],
          hasOlder: false,
          timeZone: UTC,
        }),
      ),
    ).toEqual(["day:2026-03-01", "1,2,3", "day:2026-03-02", "4"]);
  });

  it("splits messages at local midnight in another time zone", () => {
    expect(
      shape(
        timelineItems({
          messages,
          threads: [],
          hasOlder: false,
          timeZone: SYDNEY,
        }),
      ),
    ).toEqual(["day:2026-03-01", "1", "day:2026-03-02", "2,3,4"]);
  });

  it("puts a card at a day change under the new day", () => {
    expect(
      shape(
        timelineItems({
          messages,
          threads: [thread("a", "35")],
          hasOlder: false,
          timeZone: UTC,
        }),
      ),
    ).toEqual(["day:2026-03-01", "1,2,3", "day:2026-03-02", "card:a", "4"]);
  });

  it("keeps the date of the first message of each day", () => {
    const days = timelineItems({
      messages,
      threads: [],
      hasOlder: false,
      timeZone: SYDNEY,
    }).flatMap((item) => (item.type === "day" ? [item.date] : []));

    expect(days).toEqual([messages[0]?.createdAt, messages[1]?.createdAt]);
  });
});

describe("timelineItems new messages divider", () => {
  function place(input: {
    messages: MessageDto[];
    unreadAfter: string | null | undefined;
    hasOlder?: boolean;
  }) {
    return withoutDays(
      timelineItems({
        messages: input.messages,
        threads: [],
        hasOlder: input.hasOlder ?? false,
        timeZone: UTC,
        unreadAfter: input.unreadAfter,
      }),
    );
  }

  it("goes before the first assistant message after the read point", () => {
    expect(
      place({
        messages: [
          reply("1"),
          message("2"),
          message("3"),
          reply("4"),
          reply("5"),
        ],
        unreadAfter: "2",
      }),
    ).toEqual(["1,2,3", "unread", "4,5"]);
  });

  it("goes before the first assistant message when nothing was read", () => {
    expect(
      place({ messages: [message("1"), reply("2")], unreadAfter: null }),
    ).toEqual(["1", "unread", "2"]);
  });

  it("is missing without a read point or an unread reply", () => {
    expect(
      place({ messages: [message("1"), reply("2")], unreadAfter: undefined }),
    ).toEqual(["1,2"]);
    expect(
      place({ messages: [reply("1"), message("2")], unreadAfter: "1" }),
    ).toEqual(["1,2"]);
  });

  it("waits for older messages when the read point is not loaded", () => {
    const messages = [message("5"), reply("6")];

    expect(place({ messages, unreadAfter: "3", hasOlder: true })).toEqual([
      "5,6",
    ]);
    expect(place({ messages, unreadAfter: null, hasOlder: true })).toEqual([
      "5,6",
    ]);
    expect(place({ messages, unreadAfter: "5", hasOlder: true })).toEqual([
      "5",
      "unread",
      "6",
    ]);
  });

  it("comes after the day divider of its message", () => {
    expect(
      shape(
        timelineItems({
          messages: [
            message("1", { at: "2026-03-01T10:00:00Z" }),
            reply("2", "2026-03-02T10:00:00Z"),
          ],
          threads: [],
          hasOlder: false,
          timeZone: UTC,
          unreadAfter: "1",
        }),
      ),
    ).toEqual(["day:2026-03-01", "1", "day:2026-03-02", "unread", "2"]);
  });
});

describe("dayLabel", () => {
  const i18n = setupI18n({ locale: "en", messages: { en: {} } });
  const now = new Date("2026-03-11T13:30:00Z");

  it("names today and yesterday by the local day", () => {
    expect(dayLabel(i18n, new Date("2026-03-11T00:10:00Z"), now, UTC)).toBe(
      "Today",
    );
    expect(dayLabel(i18n, new Date("2026-03-10T23:50:00Z"), now, UTC)).toBe(
      "Yesterday",
    );
    expect(dayLabel(i18n, new Date("2026-03-11T12:50:00Z"), now, SYDNEY)).toBe(
      "Yesterday",
    );
    expect(dayLabel(i18n, new Date("2026-03-11T13:10:00Z"), now, SYDNEY)).toBe(
      "Today",
    );
  });

  it("names the weekday within the last week", () => {
    expect(dayLabel(i18n, new Date("2026-03-09T12:00:00Z"), now, UTC)).toBe(
      "Monday",
    );
    expect(dayLabel(i18n, new Date("2026-03-05T12:00:00Z"), now, UTC)).toBe(
      "Thursday",
    );
  });

  it("shows the date for older days", () => {
    expect(dayLabel(i18n, new Date("2026-03-04T12:00:00Z"), now, UTC)).toBe(
      "March 4",
    );
    expect(dayLabel(i18n, new Date("2025-12-24T12:00:00Z"), now, UTC)).toBe(
      "December 24, 2025",
    );
  });

  it("counts days across a daylight saving change", () => {
    const afterChange = new Date("2026-04-06T01:00:00Z");

    expect(
      dayLabel(i18n, new Date("2026-04-04T13:30:00Z"), afterChange, SYDNEY),
    ).toBe("Yesterday");
  });
});

describe("newestId", () => {
  it("returns the greatest id", () => {
    expect(newestId([null, "2", undefined, "3", "1"])).toBe("3");
    expect(newestId([])).toBeUndefined();
  });
});
