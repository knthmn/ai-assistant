import type {
  ConversationId,
  ConversationView,
  EntryRecord,
  TaskGraph,
  TaskGraphNode,
} from "@earendil-works/pi-durable";
import { describe, expect, it } from "vite-plus/test";

import {
  chatProgress,
  placedChatMessageIds,
  REPLY_REMINDER,
  rootWorking,
  subagentsWorking,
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

describe("chatProgress", () => {
  it("waits for a reply to the newest chat message", () => {
    expect(
      chatProgress(
        view([chatUser("a"), toolResult("add_message"), chatUser("b")]),
      ),
    ).toEqual({
      lastPlacedChatMessageId: "b",
      awaitingReply: true,
      replyReminded: false,
    });
  });

  it("counts only a successful add_message after it as a reply", () => {
    expect(
      chatProgress(view([chatUser("a"), toolResult("add_message", true)])),
    ).toEqual({
      lastPlacedChatMessageId: "a",
      awaitingReply: true,
      replyReminded: false,
    });
    expect(
      chatProgress(
        view([chatUser("a"), toolResult("bash"), toolResult("add_message")]),
      ),
    ).toEqual({
      lastPlacedChatMessageId: "a",
      awaitingReply: false,
      replyReminded: false,
    });
  });

  it("knows no message when the view has none", () => {
    expect(chatProgress(view([toolResult("add_message")]))).toEqual({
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

    expect(chatProgress(view([chatUser("a"), reminder]))).toMatchObject({
      awaitingReply: true,
      replyReminded: true,
    });
    expect(
      chatProgress(view([chatUser("a"), reminder, chatUser("b")])),
    ).toMatchObject({ awaitingReply: true, replyReminded: false });
  });
});

describe("placedChatMessageIds", () => {
  it("lists the chat messages in the view in order", () => {
    expect(
      placedChatMessageIds(
        view([
          chatUser("a"),
          toolResult("add_message"),
          { kind: "chat.user", data: {} },
          chatUser("b"),
        ]),
      ),
    ).toEqual(["a", "b"]);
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

describe("subagentsWorking", () => {
  it("counts other conversations with running model or tool tasks", () => {
    const child = 2 as ConversationId;
    const other = 3 as ConversationId;

    expect(
      subagentsWorking(
        graph([
          { kind: "pi.generation", conversationId: ROOT },
          { kind: "agent.subagent-reporter", conversationId: ROOT },
          { kind: "pi.generation", conversationId: child },
          { kind: "pi.tool", conversationId: child },
          { kind: "pi.tool", conversationId: other },
          {
            kind: "agent.subagent-anchor",
            conversationId: 4 as ConversationId,
          },
        ]),
        ROOT,
      ),
    ).toBe(2);
  });
});
