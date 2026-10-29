import type {
  ConversationId,
  ConversationView,
  EntryRecord,
  TaskGraph,
} from "@earendil-works/pi-durable";

export type AgentState = {
  working: boolean;
  subagentsWorking: number;
  lastPlacedChatMessageId: string | undefined;
  awaitingReply: boolean;
  replyReminded: boolean;
};

export const IDLE_AGENT_STATE: AgentState = {
  working: false,
  subagentsWorking: 0,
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

export function subagentsWorking(
  graph: TaskGraph,
  rootId: ConversationId,
): number {
  const conversations = new Set<ConversationId>();
  for (const node of Object.values(graph.tasks)) {
    if (node.conversationId === rootId) continue;
    if (!CONVERSATION_TASK_KINDS.has(node.kind)) continue;
    conversations.add(node.conversationId);
  }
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

export function placedChatMessageIds(view: ConversationView): string[] {
  return view.entries.flatMap((entry) => {
    const id = chatMessageId(entry);
    return id === undefined ? [] : [id];
  });
}

export function chatProgress(
  view: ConversationView,
): Pick<
  AgentState,
  "lastPlacedChatMessageId" | "awaitingReply" | "replyReminded"
> {
  let replied = false;
  let reminded = false;
  for (let index = view.entries.length - 1; index >= 0; index--) {
    const entry = view.entries[index];
    if (entry === undefined) continue;
    if (entry.kind === CHAT_USER_ENTRY_KIND) {
      return {
        lastPlacedChatMessageId: chatMessageId(entry),
        awaitingReply: !replied,
        replyReminded: reminded,
      };
    }
    if (isReplyResult(entry)) replied = true;
    if (isReplyReminder(entry)) reminded = true;
  }
  return {
    lastPlacedChatMessageId: undefined,
    awaitingReply: false,
    replyReminded: false,
  };
}

export function sameAgentState(a: AgentState, b: AgentState): boolean {
  return (
    a.working === b.working &&
    a.subagentsWorking === b.subagentsWorking &&
    a.lastPlacedChatMessageId === b.lastPlacedChatMessageId &&
    a.awaitingReply === b.awaitingReply &&
    a.replyReminded === b.replyReminded
  );
}
