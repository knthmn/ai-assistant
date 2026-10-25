import { describe, expect, it } from "vite-plus/test";

import type { MessageDto } from "@/definitions/message.defn";

import {
  dayKey,
  FOCUS_SEARCH_MAX_MESSAGES,
  focusStep,
  insertMessage,
  messageGroups,
  type ThreadData,
  threadMessages,
  visiblePending,
} from "./threadData";
import type { PendingMessage } from "./usePendingMessages";

function message(id: string): MessageDto {
  return {
    id,
    author: "user",
    level: "normal",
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

describe("messageGroups", () => {
  function at(
    id: string,
    author: MessageDto["author"],
    time: string,
  ): MessageDto {
    return { ...message(id), author, createdAt: new Date(time) };
  }

  it("groups messages from one author in the same minute", () => {
    const messages = [
      at("a", "user", "2026-10-18T10:00:05Z"),
      at("b", "user", "2026-10-18T10:00:50Z"),
      at("c", "assistant", "2026-10-18T10:00:55Z"),
      at("d", "assistant", "2026-10-18T10:01:00Z"),
      at("e", "user", "2026-10-18T10:01:10Z"),
    ];

    expect(
      messageGroups(messages, "UTC").map((group) =>
        group.map((entry) => entry.id),
      ),
    ).toEqual([["a", "b"], ["c"], ["d"], ["e"]]);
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

describe("focusStep", () => {
  const base = { hasOlder: true, loadingOlder: false, olderFailed: false };
  const loaded = ["0002", "0003"].map(message);

  it("shows a loaded message", () => {
    expect(focusStep({ ...base, target: "0002", messages: loaded })).toBe(
      "show",
    );
  });

  it("waits for a message newer than the thread", () => {
    expect(focusStep({ ...base, target: "0009", messages: loaded })).toBe(
      "wait",
    );
  });

  it("loads older messages until it finds the message", () => {
    expect(focusStep({ ...base, target: "0001", messages: loaded })).toBe(
      "loadOlder",
    );
    expect(
      focusStep({
        ...base,
        target: "0001",
        messages: loaded,
        loadingOlder: true,
      }),
    ).toBe("wait");
    expect(
      focusStep({
        ...base,
        target: "0001",
        messages: loaded,
        olderFailed: true,
      }),
    ).toBe("wait");
  });

  it("gives up without older messages or after the search limit", () => {
    expect(
      focusStep({ ...base, target: "0001", messages: loaded, hasOlder: false }),
    ).toBe("giveUp");
    const many = Array.from({ length: FOCUS_SEARCH_MAX_MESSAGES }, (_, index) =>
      message(String(index + 10).padStart(5, "0")),
    );
    expect(focusStep({ ...base, target: "00001", messages: many })).toBe(
      "giveUp",
    );
  });
});
