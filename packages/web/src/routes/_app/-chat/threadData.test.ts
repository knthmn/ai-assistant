import { describe, expect, it } from "vite-plus/test";

import type { MessageDto } from "@/definitions/message.defn";

import {
  dayKey,
  FOCUS_SEARCH_MAX_MESSAGES,
  focusLocation,
  focusStep,
  insertMessage,
  keepUnchangedMessages,
  markRead,
  messageGroups,
  placeMessages,
  removeMessages,
  type ThreadData,
  threadMessages,
  updateMessage,
  visiblePending,
} from "./threadData";
import type { PendingMessage } from "./usePendingMessages";

function message(id: string): MessageDto {
  return {
    id,
    author: "user",
    level: "normal",
    text: id,
    threadId: null,
    clientKey: null,
    files: [],
    linkCard: null,
    replyTo: null,
    createdAt: new Date(0),
    readAt: null,
    editedAt: null,
  };
}

function thread(...pages: string[][]): ThreadData {
  return {
    pages: pages.map((ids) => ({ messages: ids.map(message), hasMore: false })),
    pageParams: pages.map(() => undefined),
  };
}

describe("keepUnchangedMessages", () => {
  it("keeps the same object for a message that a refetch did not change", () => {
    const previous = thread(["2", "1"]);
    const read = { ...message("1"), readAt: new Date(1) };
    const next: ThreadData = {
      pages: [
        { messages: [message("3"), message("2")], hasMore: true },
        { messages: [read], hasMore: false },
      ],
      pageParams: [undefined, "2"],
    };

    const result = threadMessages(keepUnchangedMessages(previous, next));
    const before = threadMessages(previous);

    expect(result).toEqual(threadMessages(next));
    expect(result[1]).toBe(before[1]);
    expect(result[0]).not.toBe(before[0]);
  });
});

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
      thread: "main",
      clientKey: "stored-key",
      text: "1",
      files: [],
      replyTo: null,
      state: "failed",
    };
    const waiting: PendingMessage = {
      thread: "main",
      clientKey: "other-key",
      text: "2",
      files: [],
      replyTo: null,
      state: "sending",
    };

    expect(visiblePending([stored], [sent, waiting])).toEqual([waiting]);
  });
});

describe("focusStep", () => {
  const base = {
    hasOlder: true,
    loadingOlder: false,
    olderFailed: false,
    waitForNewer: true,
  };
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

  it("does not wait for a stale search hit after loading the latest messages", () => {
    expect(
      focusStep({
        ...base,
        target: "0009",
        messages: loaded,
        waitForNewer: false,
      }),
    ).toBe("giveUp");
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

function ids(data: ThreadData | undefined) {
  return data?.pages.map((page) => page.messages.map((entry) => entry.id));
}

describe("removeMessages", () => {
  it("removes moved messages from every page", () => {
    expect(
      ids(removeMessages(thread(["3", "2"], ["1"]), new Set(["2", "1"]))),
    ).toEqual([["3"], []]);
  });

  it("keeps data without the messages", () => {
    const data = thread(["3"]);
    expect(removeMessages(data, new Set(["9"]))).toBe(data);
  });
});

describe("placeMessages", () => {
  it("puts a moved message into the page that covers it", () => {
    const data: ThreadData = {
      pages: [
        { messages: ["6", "5"].map(message), hasMore: true },
        { messages: ["3", "2"].map(message), hasMore: true },
      ],
      pageParams: [undefined, "5"],
    };

    expect(ids(placeMessages(data, [message("4"), message("7")]))).toEqual([
      ["7", "6", "5"],
      ["4", "3", "2"],
    ]);
  });

  it("skips a message older than the loaded pages", () => {
    const data: ThreadData = {
      pages: [{ messages: ["6", "5"].map(message), hasMore: true }],
      pageParams: [undefined],
    };

    expect(placeMessages(data, [message("1")])).toBe(data);
  });

  it("puts an old message into the last page when nothing is older", () => {
    expect(ids(placeMessages(thread(["6"], ["5"]), [message("1")]))).toEqual([
      ["6"],
      ["5", "1"],
    ]);
    expect(ids(placeMessages(thread([]), [message("1")]))).toEqual([["1"]]);
  });
});

describe("markRead", () => {
  it("sets the read time of the listed unread messages in every page", () => {
    const data = thread(["3", "2"], ["1"]);
    const readAt = new Date(5);

    const result = markRead(data, [
      { id: "1", readAt },
      { id: "3", readAt },
      { id: "9", readAt },
    ]);

    expect(
      threadMessages(result).map((entry) => [entry.id, entry.readAt]),
    ).toEqual([
      ["1", readAt],
      ["2", null],
      ["3", readAt],
    ]);
  });

  it("keeps an earlier read time and the same data when nothing changes", () => {
    const earlier = new Date(1);
    const data = markRead(thread(["1"]), [{ id: "1", readAt: earlier }]);

    expect(markRead(data, [{ id: "1", readAt: new Date(2) }])).toBe(data);
    expect(markRead(data, [{ id: "7", readAt: new Date(2) }])).toBe(data);
  });
});

describe("focusLocation", () => {
  const other = "0198f2a0-0000-7000-8000-0000000000aa";
  const base = {
    failed: false,
    found: true,
    focusRef: "main" as const,
    currentRef: "main" as const,
  };

  it("shows a message of the current thread", () => {
    expect(focusLocation(base)).toBe("here");
  });

  it("waits for the location", () => {
    expect(
      focusLocation({ ...base, found: undefined, focusRef: undefined }),
    ).toBe("wait");
  });

  it("follows a linked message to its thread", () => {
    expect(focusLocation({ ...base, focusRef: other })).toBe("navigate");
  });

  it("reports a missing message or a failed lookup", () => {
    expect(focusLocation({ ...base, found: false, focusRef: undefined })).toBe(
      "notFound",
    );
    expect(focusLocation({ ...base, failed: true, focusRef: undefined })).toBe(
      "notFound",
    );
  });
});

describe("updateMessage", () => {
  it("replaces the message and the excerpt of quotes of it", () => {
    const data = thread(["3", "2"], ["1"]);
    const quoting = data.pages[0]?.messages[0];
    if (quoting === undefined) throw new Error("no message");
    quoting.replyTo = {
      id: "1",
      author: "assistant",
      excerpt: "1",
      threadId: null,
      file: null,
    };
    const edited = {
      ...message("1"),
      text: "One\nedited",
      editedAt: new Date(1),
    };

    const result = updateMessage(data, edited);

    const messages = threadMessages(result);
    expect(messages[0]).toBe(edited);
    expect(messages[2]?.replyTo?.excerpt).toBe("One edited");
    expect(messages[1]).toBe(data.pages[0]?.messages[1]);
  });

  it("keeps the data when the message is not loaded", () => {
    const data = thread(["2"]);

    expect(updateMessage(data, message("9"))).toBe(data);
    expect(updateMessage(undefined, message("9"))).toBeUndefined();
  });
});
