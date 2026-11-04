import * as z from "zod";

import { LinkPreviewDto } from "./linkPreview.defn";
import { MEDIA_PAGE_MAX, MediaFilter, MediaScope } from "./media.defn";
import { MessageAuthor } from "./message.defn";

export const LinkQuery = MediaFilter.extend({
  scope: MediaScope,
  before: z.uuid().toLowerCase().optional(),
  limit: z.number().int().min(1).max(MEDIA_PAGE_MAX).default(50),
});
export type LinkQuery = z.infer<typeof LinkQuery>;

export const LinkDto = z.object({
  id: z.uuid(),
  url: z.string(),
  title: z.string().nullable(),
  domain: z.string(),
  previewId: z.uuid().nullable(),
  preview: LinkPreviewDto.nullable(),
  messageId: z.uuid(),
  threadId: z.uuid().nullable(),
  author: MessageAuthor,
  createdAt: z.date(),
});
export type LinkDto = z.infer<typeof LinkDto>;

export const LinkPageDto = z.object({
  items: z.array(LinkDto),
  hasMore: z.boolean(),
  total: z.number().int().nonnegative().nullable(),
});
export type LinkPageDto = z.infer<typeof LinkPageDto>;
