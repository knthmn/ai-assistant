import * as z from "zod";

export const FILE_MAX_BYTES = 100 * 1024 * 1024;
export const FILES_PER_MESSAGE_MAX = 10;

export const INLINE_IMAGE_TYPES: ReadonlySet<string> = new Set([
  "image/png",
  "image/jpeg",
  "image/gif",
  "image/webp",
]);

export function isInlineImage(mediaType: string): boolean {
  return INLINE_IMAGE_TYPES.has(mediaType);
}

export const AttachmentDto = z.object({
  id: z.uuid(),
  name: z.string(),
  size: z.number().int().nonnegative(),
  mediaType: z.string(),
});
export type AttachmentDto = z.infer<typeof AttachmentDto>;

export function attachmentUrl(id: string): string {
  return `/api/files/${id}`;
}
