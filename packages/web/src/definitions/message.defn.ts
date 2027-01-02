import * as z from "zod";

import { AgentLiveStatusDto } from "./agentStatus.defn";
import {
  AttachmentDto,
  FILE_MAX_BYTES,
  FILES_PER_MESSAGE_MAX,
} from "./attachment.defn";
import { LinkCardDto, LinkPreviewDto } from "./linkPreview.defn";
import { ThreadRef, ThreadSummaryDto, ThreadTarget } from "./thread.defn";

export const messageAuthors = ["user", "assistant"] as const;
export const messageLevels = ["normal", "attention"] as const;

export const MessageAuthor = z.enum(messageAuthors);
export type MessageAuthor = z.infer<typeof MessageAuthor>;

export const MessageLevel = z.enum(messageLevels);
export type MessageLevel = z.infer<typeof MessageLevel>;

export const MESSAGE_TEXT_MAX_LENGTH = 20_000;
export const QUOTE_EXCERPT_MAX_LENGTH = 200;
export const MESSAGE_EDIT_WINDOW_MS = 5 * 60 * 1000;

export function quoteExcerpt(
  text: string,
  maxLength = QUOTE_EXCERPT_MAX_LENGTH,
): string {
  const flat = text.replaceAll(/\s+/gu, " ").trim();
  const chars = Array.from(flat);
  if (chars.length <= maxLength) return flat;
  return `${chars
    .slice(0, maxLength - 1)
    .join("")
    .trimEnd()}…`;
}

export const MessageQuoteDto = z.object({
  id: z.uuid(),
  author: MessageAuthor,
  excerpt: z.string(),
  threadId: z.uuid().nullable(),
  file: AttachmentDto.nullable(),
});
export type MessageQuoteDto = z.infer<typeof MessageQuoteDto>;

export const MessageDto = z.object({
  id: z.uuid(),
  author: MessageAuthor,
  level: MessageLevel,
  text: z.string(),
  threadId: z.uuid().nullable(),
  clientKey: z.uuid().nullable(),
  files: z.array(AttachmentDto),
  linkCard: LinkCardDto.nullable(),
  replyTo: MessageQuoteDto.nullable(),
  createdAt: z.date(),
  readAt: z.date().nullable(),
  editedAt: z.date().nullable(),
});
export type MessageDto = z.infer<typeof MessageDto>;

export const MessageSendDto = MessageDto.extend({
  filesReplayed: z.literal(true).optional(),
});
export type MessageSendDto = z.infer<typeof MessageSendDto>;

export const MessageCreateInput = z
  .object({
    text: z.string().trim().max(MESSAGE_TEXT_MAX_LENGTH),
    thread: ThreadTarget.default("main"),
    clientKey: z.uuid().toLowerCase(),
    replyTo: z.uuid().toLowerCase().optional(),
    files: z
      .array(z.file().max(FILE_MAX_BYTES))
      .max(FILES_PER_MESSAGE_MAX)
      .default([]),
  })
  .refine((input) => input.text !== "" || input.files.length > 0, {
    message: "A message needs text or files",
    path: ["text"],
  });
export type MessageCreateInput = z.infer<typeof MessageCreateInput>;

export const MessageDeliveryQuery = z.object({
  clientKey: MessageCreateInput.shape.clientKey,
});
export type MessageDeliveryQuery = z.infer<typeof MessageDeliveryQuery>;

export const MessageQuery = z.object({
  thread: ThreadRef.default("main"),
  before: z.uuid().toLowerCase().optional(),
  limit: z.number().int().min(1).max(100).default(50),
});
export type MessageQuery = z.infer<typeof MessageQuery>;

export const MessagePageDto = z.object({
  messages: z.array(MessageDto),
  hasMore: z.boolean(),
});
export type MessagePageDto = z.infer<typeof MessagePageDto>;

export const MessageHistoryQuery = z.object({
  before: z.uuid().toLowerCase().optional(),
  limit: z.number().int().min(1).max(500).default(200),
});
export type MessageHistoryQuery = z.infer<typeof MessageHistoryQuery>;

export const MessageHistoryPageDto = MessagePageDto.extend({
  revision: z.number().int().nonnegative(),
});
export type MessageHistoryPageDto = z.infer<typeof MessageHistoryPageDto>;

export const MESSAGE_SEARCH_LIMIT = 500;
export const MESSAGE_SEARCH_MAX_LENGTH = 200;

export const MessageSearchQuery = z.object({
  scope: ThreadRef,
  query: z.string().trim().min(1).max(MESSAGE_SEARCH_MAX_LENGTH),
});
export type MessageSearchQuery = z.infer<typeof MessageSearchQuery>;

export const MessageSearchResultDto = z.object({
  ids: z.array(z.uuid()),
  total: z.number().int().nonnegative(),
});
export type MessageSearchResultDto = z.infer<typeof MessageSearchResultDto>;

export const CHAT_STREAM_HEARTBEAT_MS = 15_000;
export const CHAT_STREAM_LIFETIME_MS = CHAT_STREAM_HEARTBEAT_MS * 3;

export const ChatStreamInput = z.object({
  after: z.uuid().toLowerCase().optional(),
});
export type ChatStreamInput = z.infer<typeof ChatStreamInput>;

export const AgentStatus = z.object({
  working: z.boolean(),
  agents: z.array(AgentLiveStatusDto).nullable(),
});
export type AgentStatus = z.infer<typeof AgentStatus>;

export const MessageReadDto = z.object({ id: z.uuid(), readAt: z.date() });
export type MessageReadDto = z.infer<typeof MessageReadDto>;

const ChatStatusEventDto = AgentStatus.extend({ type: z.literal("status") });
const ChatReplyFailedEventDto = z.object({
  type: z.literal("replyFailed"),
  messageId: z.uuid(),
});
const ChatThreadsEventDto = z.object({
  type: z.literal("threads"),
  threads: z.array(ThreadSummaryDto),
  mainUnread: z.boolean(),
  mainReadUpToId: z.uuid().nullable(),
});

export const ChatEventDto = z.discriminatedUnion("type", [
  z.object({ type: z.literal("message"), message: MessageDto }),
  ChatStatusEventDto,
  ChatReplyFailedEventDto,
  z.object({ type: z.literal("read"), messages: z.array(MessageReadDto) }),
  ChatThreadsEventDto,
  z.object({ type: z.literal("updated"), message: MessageDto }),
  z.object({
    type: z.literal("moved"),
    messages: z.array(MessageDto),
    from: z.array(ThreadRef),
    to: ThreadRef,
  }),
  z.object({
    type: z.literal("linkPreview"),
    preview: LinkPreviewDto,
    messages: z.array(
      z.object({
        id: z.uuid(),
        threadId: z.uuid().nullable(),
        linkCard: LinkCardDto,
      }),
    ),
  }),
]);
export type ChatEventDto = z.infer<typeof ChatEventDto>;

export const ChatChangesInput = z.object({
  since: z.number().int().nonnegative(),
});
export type ChatChangesInput = z.infer<typeof ChatChangesInput>;

export const ChatChangeEventDto = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("messages"),
    messages: z.array(MessageDto),
    revision: z.number().int().positive(),
  }),
  z.object({ type: z.literal("reset") }),
  ChatThreadsEventDto,
  ChatStatusEventDto,
  ChatReplyFailedEventDto,
]);
export type ChatChangeEventDto = z.infer<typeof ChatChangeEventDto>;

export const ChatSummaryDto = z.object({
  mainUnread: z.boolean(),
  threads: z.array(ThreadSummaryDto).optional(),
  status: AgentStatus,
});
export type ChatSummaryDto = z.infer<typeof ChatSummaryDto>;
