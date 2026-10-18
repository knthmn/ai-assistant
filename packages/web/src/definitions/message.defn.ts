import * as z from "zod";

export const messageAuthors = ["user", "assistant"] as const;

export const MessageAuthor = z.enum(messageAuthors);
export type MessageAuthor = z.infer<typeof MessageAuthor>;

export const MessageDto = z.object({
  id: z.uuid(),
  author: MessageAuthor,
  text: z.string(),
  createdAt: z.date(),
});
export type MessageDto = z.infer<typeof MessageDto>;

export const MessageCreateInput = z.object({
  text: z.string().trim().min(1).max(20_000),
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
