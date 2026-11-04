import * as z from "zod";

import { AttachmentDto, AttachmentKind } from "./attachment.defn";
import { MessageAuthor } from "./message.defn";
import { ThreadRef } from "./thread.defn";

export const MEDIA_SCOPE_ALL = "all";
export const MEDIA_PAGE_MAX = 100;
export const MEDIA_EXCERPT_MAX_LENGTH = 280;
export const MEDIA_SEARCH_MAX_LENGTH = 200;

export const MediaScope = z.union([ThreadRef, z.literal(MEDIA_SCOPE_ALL)]);
export type MediaScope = z.infer<typeof MediaScope>;

const AttachmentCursor = z.uuid().toLowerCase();

export const MediaFilter = z.object({
  query: z.string().trim().max(MEDIA_SEARCH_MAX_LENGTH).optional(),
  author: MessageAuthor.optional(),
  from: z.date().optional(),
  to: z.date().optional(),
});
export type MediaFilter = z.infer<typeof MediaFilter>;

export const MediaQuery = MediaFilter.extend({
  scope: MediaScope.optional(),
  kinds: z.array(AttachmentKind).min(1).optional(),
  around: AttachmentCursor.optional(),
  before: AttachmentCursor.optional(),
  after: AttachmentCursor.optional(),
  limit: z.number().int().min(1).max(MEDIA_PAGE_MAX).default(50),
})
  .refine(
    (input) =>
      [input.around, input.before, input.after].filter(
        (cursor) => cursor !== undefined,
      ).length <= 1,
    { message: "Use at most one of around, before and after" },
  )
  .refine((input) => input.scope !== undefined || input.around !== undefined, {
    message: "A query without a scope needs around",
    path: ["scope"],
  });
export type MediaQuery = z.infer<typeof MediaQuery>;

export const MediaItemDto = AttachmentDto.extend({
  messageId: z.uuid(),
  threadId: z.uuid().nullable(),
  author: MessageAuthor,
  createdAt: z.date(),
  excerpt: z.string(),
});
export type MediaItemDto = z.infer<typeof MediaItemDto>;

export const MediaPageDto = z.object({
  scope: MediaScope,
  items: z.array(MediaItemDto),
  offset: z.number().int().nonnegative(),
  total: z.number().int().nonnegative(),
});
export type MediaPageDto = z.infer<typeof MediaPageDto>;

export function mediaExcerpt(text: string): string {
  const flat = text.replace(/\s+/gu, " ").trim();
  return flat.length <= MEDIA_EXCERPT_MAX_LENGTH
    ? flat
    : `${flat.slice(0, MEDIA_EXCERPT_MAX_LENGTH - 1).trimEnd()}…`;
}
