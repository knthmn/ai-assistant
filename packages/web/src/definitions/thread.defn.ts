import * as z from "zod";

export const MAIN_THREAD = "main";
export const THREAD_TITLE_MAX_LENGTH = 100;

export const ThreadRef = z.union([
  z.literal(MAIN_THREAD),
  z.uuid().toLowerCase(),
]);
export type ThreadRef = z.infer<typeof ThreadRef>;

export function normalizeThreadTitle(title: string): string {
  return title.replace(/\s+/gu, " ").trim();
}

const ThreadTitle = z
  .string()
  .max(THREAD_TITLE_MAX_LENGTH)
  .transform(normalizeThreadTitle);

const NewThread = z.object({ new: z.object({}) });

export const ThreadTarget = z.union([ThreadRef, NewThread]);
export type ThreadTarget = z.infer<typeof ThreadTarget>;

export function threadIdOf(ref: ThreadRef): string | null {
  return ref === MAIN_THREAD ? null : ref;
}

export function threadRefOf(threadId: string | null): ThreadRef {
  return threadId ?? MAIN_THREAD;
}

export const ThreadSummaryDto = z.object({
  id: z.uuid(),
  title: z.string(),
  archivedAt: z.date().nullable(),
  createdAt: z.date(),
  firstMessageId: z.uuid().nullable(),
  lastMessageId: z.uuid().nullable(),
  lastMessageAt: z.date().nullable(),
  messageCount: z.number().int().nonnegative(),
  unread: z.boolean(),
  readUpToId: z.uuid().nullable(),
});
export type ThreadSummaryDto = z.infer<typeof ThreadSummaryDto>;

export const ThreadListInput = z.object({
  archived: z.boolean().optional(),
});
export type ThreadListInput = z.infer<typeof ThreadListInput>;

export const ThreadGetInput = z.object({ id: z.uuid().toLowerCase() });
export type ThreadGetInput = z.infer<typeof ThreadGetInput>;

export const ThreadUpdateInput = z.object({
  id: z.uuid().toLowerCase(),
  title: ThreadTitle.optional(),
  archived: z.boolean().optional(),
});
export type ThreadUpdateInput = z.infer<typeof ThreadUpdateInput>;

export const ThreadReadInput = z.object({
  id: ThreadRef,
  upToId: z.uuid().toLowerCase(),
});
export type ThreadReadInput = z.infer<typeof ThreadReadInput>;

export const MOVE_MESSAGES_MAX = 500;

export const MessageMoveInput = z.object({
  messageIds: z.array(z.uuid().toLowerCase()).min(1).max(MOVE_MESSAGES_MAX),
  to: ThreadTarget,
});
export type MessageMoveInput = z.infer<typeof MessageMoveInput>;

export const MessageMoveResultDto = z.object({
  threadId: z.uuid().nullable(),
});
export type MessageMoveResultDto = z.infer<typeof MessageMoveResultDto>;

export const MessageLocateInput = z.object({
  messageId: z.uuid().toLowerCase(),
});
export type MessageLocateInput = z.infer<typeof MessageLocateInput>;

export const MessageLocationDto = z.object({
  found: z.boolean(),
  threadId: z.uuid().nullable(),
});
export type MessageLocationDto = z.infer<typeof MessageLocationDto>;
