import type {
  ConversationId,
  ConversationView,
  EntryRecord,
  TaskGraph,
} from "@earendil-works/pi-durable";

export type AgentState = {
  working: boolean;
  agentsWorking: number;
  lastPlacedChatMessageId: string | undefined;
  awaitingReply: boolean;
  replyReminded: boolean;
};

export const IDLE_AGENT_STATE: AgentState = {
  working: false,
  agentsWorking: 0,
  lastPlacedChatMessageId: undefined,
  awaitingReply: false,
  replyReminded: false,
};

export const REPLY_REMINDER =
  "[notice] You have not sent a message since the user's last message. If the user needs a reply, send it with add_message. If not, end your turn.";

export const CHAT_USER_ENTRY_KIND = "chat.user";
const REPLY_TOOL_NAME = "add_message";
const CONVERSATION_TASK_KINDS = new Set(["pi.generation", "pi.tool"]);

type InboxItem = { mode: string };

export function rootWorking(view: ConversationView): boolean {
  const live = view.docs["pi.live"] as { run?: unknown } | undefined;
  if (live?.run !== undefined) return true;
  const inbox = view.docs["pi.inbox"] as { items?: InboxItem[] } | undefined;
  return (inbox?.items ?? []).some((item) => item.mode !== "write");
}

export function workingConversations(graph: TaskGraph): Set<ConversationId> {
  return new Set(
    Object.values(graph.tasks)
      .filter((node) => CONVERSATION_TASK_KINDS.has(node.kind))
      .map((node) => node.conversationId),
  );
}

export function agentsWorking(
  graph: TaskGraph,
  rootId: ConversationId,
): number {
  const conversations = workingConversations(graph);
  conversations.delete(rootId);
  return conversations.size;
}

function isReplyResult(entry: EntryRecord): boolean {
  const [message] = entry.model ?? [];
  return (
    message?.role === "toolResult" &&
    message.toolName === REPLY_TOOL_NAME &&
    !message.isError
  );
}

function isReplyReminder(entry: EntryRecord): boolean {
  const [message] = entry.model ?? [];
  return message?.role === "user" && message.content === REPLY_REMINDER;
}

function chatMessageId(entry: EntryRecord): string | undefined {
  if (entry.kind !== CHAT_USER_ENTRY_KIND) return undefined;
  const data = entry.data as { messageId?: unknown } | undefined;
  return typeof data?.messageId === "string" ? data.messageId : undefined;
}

export type ChatProgress = Pick<
  AgentState,
  "lastPlacedChatMessageId" | "awaitingReply" | "replyReminded"
> & { placed: boolean };

export type ChatHistory = {
  progress: ChatProgress;
  placedIds: readonly string[];
  repliedAfter: boolean;
  remindedAfter: boolean;
};

export const PLACED_IDS_LIMIT = 200;

export const NO_CHAT_HISTORY: ChatHistory = {
  progress: {
    lastPlacedChatMessageId: undefined,
    awaitingReply: false,
    replyReminded: false,
    placed: false,
  },
  placedIds: [],
  repliedAfter: false,
  remindedAfter: false,
};

function limitPlaced(ids: readonly string[]): readonly string[] {
  return ids.length > PLACED_IDS_LIMIT ? ids.slice(-PLACED_IDS_LIMIT) : ids;
}

export function advanceChatHistory(
  history: ChatHistory,
  entries: readonly EntryRecord[],
): ChatHistory {
  let progress = history.progress;
  const placedIds = [...history.placedIds];
  for (const entry of entries) {
    if (entry.kind === CHAT_USER_ENTRY_KIND) {
      const id = chatMessageId(entry);
      if (id !== undefined) placedIds.push(id);
      progress = {
        lastPlacedChatMessageId: id,
        awaitingReply: true,
        replyReminded: false,
        placed: true,
      };
    } else if (progress.placed && isReplyResult(entry)) {
      progress = { ...progress, awaitingReply: false };
    } else if (progress.placed && isReplyReminder(entry)) {
      progress = { ...progress, replyReminded: true };
    }
  }
  return { ...history, progress, placedIds: limitPlaced(placedIds) };
}

export function rewindChatHistory(
  history: ChatHistory,
  newestFirst: readonly EntryRecord[],
): ChatHistory {
  let { progress, repliedAfter, remindedAfter } = history;
  const older: string[] = [];
  for (const entry of newestFirst) {
    if (entry.kind === CHAT_USER_ENTRY_KIND) {
      const id = chatMessageId(entry);
      if (id !== undefined) older.unshift(id);
      if (!progress.placed) {
        progress = {
          lastPlacedChatMessageId: id,
          awaitingReply: !repliedAfter,
          replyReminded: remindedAfter,
          placed: true,
        };
      }
    } else if (!progress.placed) {
      if (isReplyResult(entry)) repliedAfter = true;
      if (isReplyReminder(entry)) remindedAfter = true;
    }
  }
  return {
    progress,
    placedIds: limitPlaced([...older, ...history.placedIds]),
    repliedAfter,
    remindedAfter,
  };
}

export function sameAgentState(a: AgentState, b: AgentState): boolean {
  return (
    a.working === b.working &&
    a.agentsWorking === b.agentsWorking &&
    a.lastPlacedChatMessageId === b.lastPlacedChatMessageId &&
    a.awaitingReply === b.awaitingReply &&
    a.replyReminded === b.replyReminded
  );
}
