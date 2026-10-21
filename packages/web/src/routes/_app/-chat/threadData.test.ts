import { describe, expect, it } from "vite-plus/test";

import type { MessageDto } from "@/definitions/message.defn";

import {
  dayKey,
  insertMessage,
  type ThreadData,
  threadMessages,
  visiblePending,
} from "./threadData";
import type { PendingMessage } from "./usePendingMessages";

function message(id: string): MessageDto {
  return {
    id,
    author: "user",
    text: id,
    clientKey: null,
    files: [],
    createdAt: new Date(0),
  };
}

function thread(...pages: string[][]): ThreadData {
  return {
    pages: pages.map((ids) => ({ messages: ids.map(message), hasMore: false })),
    pageParams: pages.map(() => undefined),
  };
}

describe("insertMessage", () => {
  it("adds a message to the newest page in id order", () => {
    const data = thread(["3", "1"], ["0"]);

    const result = insertMessage(data, message("2"));

    expect(threadMessages(result).map((entry) => entry.id)).toEqual([
      "0",
      "1",
      "2",
      "3",
    ]);
  });

  it("ignores a message that is already in any page", () => {
    const data = thread(["3"], ["1"]);

    expect(insertMessage(data, message("1"))).toBe(data);
  });

  it("leaves a thread that is not loaded", () => {
    expect(insertMessage(undefined, message("1"))).toBeUndefined();
  });
});

describe("dayKey", () => {
  it("uses the given time zone", () => {
    const date = new Date("2026-10-18T13:30:00Z");

    expect(dayKey(date, "UTC")).toBe("2026-10-18");
    expect(dayKey(date, "Australia/Sydney")).toBe("2026-10-19");
  });
});

describe("visiblePending", () => {
  it("hides a pending message whose stored row is in the thread", () => {
    const stored = { ...message("1"), clientKey: "stored-key" };
    const sent: PendingMessage = {
      clientKey: "stored-key",
      text: "1",
      files: [],
      state: "failed",
    };
    const waiting: PendingMessage = {
      clientKey: "other-key",
      text: "2",
      files: [],
      state: "sending",
    };

    expect(visiblePending([stored], [sent, waiting])).toEqual([waiting]);
  });
});
