import type {
  ConversationView,
  EntryId,
  EntryRecord,
} from "@earendil-works/pi-durable";
import * as z from "zod";

import { type ThreadRef, threadRefOf } from "@/definitions/thread.defn";

export const CHAT_USER_ENTRY_KIND = "chat.user";
export const REPLY_TOOL_NAME = "add_message";

export const replyStatuses = ["done", "working"] as const;
export type ReplyStatus = (typeof replyStatuses)[number];

const replyDetailsSchema = z.object({
  messageId: z.string(),
  status: z.enum(replyStatuses),
  closes: z.array(z.string()),
});
export type ReplyDetails = z.infer<typeof replyDetailsSchema>;

export type ChatWork =
  | { type: "message"; messageId: string }
  | ({ type: "reply" } & ReplyDetails);

export type PlacedChatWork = { entryId: EntryId; work: ChatWork };

export function isReplyResult(entry: EntryRecord): boolean {
  const [message] = entry.model ?? [];
  return (
    message?.role === "toolResult" &&
    message.toolName === REPLY_TOOL_NAME &&
    !message.isError
  );
}

export function chatMessageId(entry: {
  kind: string;
  data?: unknown;
}): string | undefined {
  if (entry.kind !== CHAT_USER_ENTRY_KIND) return undefined;
  const data = entry.data as { messageId?: unknown } | undefined;
  return typeof data?.messageId === "string" ? data.messageId : undefined;
}

export function placedChatWork(entry: EntryRecord): PlacedChatWork[] {
  const messageId = chatMessageId(entry);
  if (messageId !== undefined) {
    return [{ entryId: entry.id, work: { type: "message", messageId } }];
  }
  if (!isReplyResult(entry)) return [];
  const [result] = entry.model ?? [];
  const details = replyDetailsSchema.safeParse(
    result?.role === "toolResult" ? result.details : undefined,
  );
  return details.success
    ? [{ entryId: entry.id, work: { type: "reply", ...details.data } }]
    : [];
}

export function runStart(view: ConversationView): EntryId | undefined {
  const live = view.docs["pi.live"] as
    | { run?: { first?: EntryId } }
    | undefined;
  return live?.run?.first;
}

export function currentChatWork(
  placed: readonly PlacedChatWork[],
  view: ConversationView,
): PlacedChatWork[] {
  const first = runStart(view);
  return first === undefined
    ? []
    : placed.filter(({ entryId }) => entryId >= first);
}

export function queuedChatWork(view: ConversationView): ChatWork[] {
  const inbox = view.docs["pi.inbox"] as
    | { items?: { entry?: { kind: string; data?: unknown } }[] }
    | undefined;
  return (inbox?.items ?? []).flatMap(({ entry }) => {
    const messageId = entry === undefined ? undefined : chatMessageId(entry);
    return messageId === undefined ? [] : [{ type: "message", messageId }];
  });
}

export function openChatWork(work: readonly ChatWork[]): string[] {
  const closed = new Set(
    work.flatMap((item) => (item.type === "reply" ? item.closes : [])),
  );
  return work.flatMap((item) =>
    (item.type === "reply" && item.status === "done") ||
    closed.has(item.messageId)
      ? []
      : [item.messageId],
  );
}

export function chatsOf(
  messageIds: readonly string[],
  threadIds: ReadonlyMap<string, string | null>,
): ThreadRef[] {
  const chats = messageIds.flatMap((messageId) => {
    const threadId = threadIds.get(messageId);
    return threadId === undefined ? [] : [threadRefOf(threadId)];
  });
  return [...new Set(chats)];
}
