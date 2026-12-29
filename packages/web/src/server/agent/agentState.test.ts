import type {
  ConversationId,
  ConversationView,
  EntryRecord,
  TaskGraph,
  TaskGraphNode,
} from "@earendil-works/pi-durable";
import { describe, expect, it } from "vite-plus/test";

import {
  advanceChatHistory,
  NO_CHAT_HISTORY,
  REPLY_REMINDER,
  rewindChatHistory,
  rootWorking,
  workingConversations,
} from "@/server/agent/agentState";

const ROOT = 1 as ConversationId;

function view(
  entries: Partial<EntryRecord>[],
  docs: ConversationView["docs"] = {},
): ConversationView {
  return {
    conversation: {} as ConversationView["conversation"],
    entries: entries as EntryRecord[],
    docs,
  };
}

function toolResult(toolName: string, isError = false): Partial<EntryRecord> {
  return {
    kind: "pi.tool-result",
    model: [
      {
        role: "toolResult",
        toolCallId: "call",
        toolName,
        content: [],
        isError,
        timestamp: 0,
      },
    ],
  };
}

function chatUser(messageId: string): Partial<EntryRecord> {
  return { kind: "chat.user", data: { messageId } };
}

function graph(nodes: Pick<TaskGraphNode, "kind" | "conversationId">[]) {
  return {
    tasks: Object.fromEntries(
      nodes.map((node, index) => [String(index), node as TaskGraphNode]),
    ),
  } satisfies TaskGraph;
}

function progressBothWays(entries: Partial<EntryRecord>[]) {
  const records = entries as EntryRecord[];
  const forward = advanceChatHistory(NO_CHAT_HISTORY, records);
  const backward = rewindChatHistory(NO_CHAT_HISTORY, [...records].reverse());
  expect(backward.progress).toEqual(forward.progress);
  expect(backward.placedIds).toEqual(forward.placedIds);
  const { placed: _placed, ...progress } = forward.progress;
  return progress;
}

describe("chat history", () => {
  it("waits for a reply to the newest chat message", () => {
    expect(
      progressBothWays([
        chatUser("a"),
        toolResult("add_message"),
        chatUser("b"),
      ]),
    ).toEqual({
      lastPlacedChatMessageId: "b",
      awaitingReply: true,
      replyReminded: false,
    });
  });

  it("counts only a successful add_message after it as a reply", () => {
    expect(
      progressBothWays([chatUser("a"), toolResult("add_message", true)]),
    ).toEqual({
      lastPlacedChatMessageId: "a",
      awaitingReply: true,
      replyReminded: false,
    });
    expect(
      progressBothWays([
        chatUser("a"),
        toolResult("bash"),
        toolResult("add_message"),
      ]),
    ).toEqual({
      lastPlacedChatMessageId: "a",
      awaitingReply: false,
      replyReminded: false,
    });
  });

  it("knows no message when there is none", () => {
    expect(progressBothWays([toolResult("add_message")])).toEqual({
      lastPlacedChatMessageId: undefined,
      awaitingReply: false,
      replyReminded: false,
    });
  });

  it("knows when the agent was reminded since the newest chat message", () => {
    const reminder: Partial<EntryRecord> = {
      kind: "pi.user",
      model: [{ role: "user", content: REPLY_REMINDER, timestamp: 0 }],
    };

    expect(progressBothWays([chatUser("a"), reminder])).toMatchObject({
      awaitingReply: true,
      replyReminded: true,
    });
    expect(
      progressBothWays([chatUser("a"), reminder, chatUser("b")]),
    ).toMatchObject({ awaitingReply: true, replyReminded: false });
  });

  it("lists the placed chat messages in order", () => {
    const entries = [
      chatUser("a"),
      toolResult("add_message"),
      { kind: "chat.user", data: {} },
      chatUser("b"),
    ] as EntryRecord[];
    expect(advanceChatHistory(NO_CHAT_HISTORY, entries).placedIds).toEqual([
      "a",
      "b",
    ]);
  });

  it("continues the history read backwards with later entries", () => {
    const older = [chatUser("a"), toolResult("add_message")] as EntryRecord[];
    const loaded = rewindChatHistory(NO_CHAT_HISTORY, [...older].reverse());
    const next = advanceChatHistory(loaded, [chatUser("b")] as EntryRecord[]);
    expect(next.placedIds).toEqual(["a", "b"]);
    expect(next.progress).toMatchObject({
      lastPlacedChatMessageId: "b",
      awaitingReply: true,
    });
  });
});

describe("rootWorking", () => {
  it("works during a run and with queued inputs, but not for queued writes", () => {
    expect(rootWorking(view([], { "pi.live": { run: {} } }))).toBe(true);
    expect(
      rootWorking(view([], { "pi.inbox": { items: [{ mode: "followUp" }] } })),
    ).toBe(true);
    expect(
      rootWorking(view([], { "pi.inbox": { items: [{ mode: "write" }] } })),
    ).toBe(false);
    expect(rootWorking(view([]))).toBe(false);
  });
});

describe("workingConversations", () => {
  it("finds the conversations with running model or tool tasks", () => {
    const child = 2 as ConversationId;
    const other = 3 as ConversationId;

    expect(
      workingConversations(
        graph([
          { kind: "pi.generation", conversationId: ROOT },
          { kind: "agent.reporter", conversationId: ROOT },
          { kind: "pi.generation", conversationId: child },
          { kind: "pi.tool", conversationId: child },
          { kind: "pi.tool", conversationId: other },
          {
            kind: "agent.anchor",
            conversationId: 4 as ConversationId,
          },
        ]),
      ),
    ).toEqual(new Set([ROOT, child, other]));
  });
});
