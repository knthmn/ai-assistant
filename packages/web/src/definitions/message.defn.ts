import * as z from "zod";

export const messageAuthors = ["user", "assistant"] as const;

export const MessageAuthor = z.enum(messageAuthors);
export type MessageAuthor = z.infer<typeof MessageAuthor>;

export const MESSAGE_TEXT_MAX_LENGTH = 20_000;

export const MessageDto = z.object({
  id: z.uuid(),
  author: MessageAuthor,
  text: z.string(),
  clientKey: z.uuid().nullable(),
  createdAt: z.date(),
});
export type MessageDto = z.infer<typeof MessageDto>;

export const MessageCreateInput = z.object({
  text: z.string().trim().min(1).max(MESSAGE_TEXT_MAX_LENGTH),
  clientKey: z.uuid().toLowerCase(),
});
export type MessageCreateInput = z.infer<typeof MessageCreateInput>;

export const MessageQuery = z.object({
  before: z.uuid().toLowerCase().optional(),
  limit: z.number().int().min(1).max(100).default(50),
});
export type MessageQuery = z.infer<typeof MessageQuery>;

export const MessagePageDto = z.object({
  messages: z.array(MessageDto),
  hasMore: z.boolean(),
});
export type MessagePageDto = z.infer<typeof MessagePageDto>;

export const CHAT_STREAM_HEARTBEAT_MS = 15_000;

export const ChatStreamInput = z.object({
  after: z.uuid().toLowerCase().optional(),
});
export type ChatStreamInput = z.infer<typeof ChatStreamInput>;

export const ChatEventDto = z.discriminatedUnion("type", [
  z.object({ type: z.literal("message"), message: MessageDto }),
  z.object({ type: z.literal("status"), working: z.boolean() }),
  z.object({ type: z.literal("replyFailed"), messageId: z.uuid() }),
]);
export type ChatEventDto = z.infer<typeof ChatEventDto>;
