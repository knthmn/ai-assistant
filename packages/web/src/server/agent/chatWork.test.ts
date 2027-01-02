import type { ConversationView, EntryRecord } from "@earendil-works/pi-durable";
import { describe, expect, it } from "vite-plus/test";

import {
  type ChatWork,
  chatsOf,
  currentChatWork,
  openChatWork,
  placedChatWork,
  queuedChatWork,
} from "@/server/agent/chatWork";

const A = "01900002-0000-7000-8000-0000000000b3";

function user(id: number, messageId: string) {
  return {
    id,
    kind: "chat.user",
    data: { messageId },
  } as unknown as EntryRecord;
}

function reply(id: number, details: unknown, isError = false) {
  return {
    id,
    kind: "pi.tool-result",
    model: [
      {
        role: "toolResult",
        toolCallId: "call",
        toolName: "add_message",
        content: [],
        details,
        isError,
        timestamp: 0,
      },
    ],
  } as unknown as EntryRecord;
}

function view(docs: Record<string, unknown>) {
  return { entries: [], docs } as unknown as ConversationView;
}

describe("chat work", () => {
  it("reads messages and successful replies with a status", () => {
    const entries = [
      user(1, "m1"),
      reply(2, { messageId: "r1", status: "working", closes: [] }),
      reply(3, { messageId: "r2", status: "done", closes: ["m1"] }, true),
      reply(4, undefined),
    ];

    expect(entries.flatMap(placedChatWork)).toEqual([
      { entryId: 1, work: { type: "message", messageId: "m1" } },
      {
        entryId: 2,
        work: { type: "reply", messageId: "r1", status: "working", closes: [] },
      },
    ]);
  });

  it("keeps only the current run", () => {
    const placed = [user(1, "m1"), user(5, "m2")].flatMap(placedChatWork);

    expect(
      currentChatWork(placed, view({ "pi.live": { run: { first: 5 } } })),
    ).toEqual([{ entryId: 5, work: { type: "message", messageId: "m2" } }]);
    expect(currentChatWork(placed, view({}))).toEqual([]);
  });

  it("reads the queued chat messages", () => {
    const inbox = {
      items: [{ mode: "followUp", entry: user(1, "m1") }, { mode: "followUp" }],
    };

    expect(queuedChatWork(view({ "pi.inbox": inbox }))).toEqual([
      { type: "message", messageId: "m1" },
    ]);
  });

  it("keeps messages and working replies open until a reply closes them", () => {
    const work: ChatWork[] = [
      { type: "message", messageId: "m1" },
      { type: "reply", messageId: "r1", status: "working", closes: [] },
      { type: "message", messageId: "m2" },
      { type: "reply", messageId: "r2", status: "done", closes: ["m1", "r1"] },
    ];

    expect(openChatWork(work.slice(0, 3))).toEqual(["m1", "r1", "m2"]);
    expect(openChatWork(work)).toEqual(["m2"]);
  });

  it("names each chat once and skips deleted messages", () => {
    const threads = new Map([
      ["m1", A],
      ["m2", null],
      ["m3", A],
    ]);

    expect(chatsOf(["m1", "m2", "m3", "deleted"], threads)).toEqual([
      A,
      "main",
    ]);
  });
});
