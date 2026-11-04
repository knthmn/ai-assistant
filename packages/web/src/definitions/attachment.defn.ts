import * as z from "zod";

export const FILE_MAX_BYTES = 100 * 1024 * 1024;
export const FILES_PER_MESSAGE_MAX = 10;
export const TEXT_PREVIEW_MAX_BYTES = 1024 * 1024;

export const INLINE_IMAGE_TYPES: ReadonlySet<string> = new Set([
  "image/png",
  "image/jpeg",
  "image/gif",
  "image/webp",
]);

export function isInlineImage(mediaType: string): boolean {
  return INLINE_IMAGE_TYPES.has(mediaType);
}

export const INLINE_MEDIA_TYPES: ReadonlySet<string> = new Set([
  "video/mp4",
  "video/webm",
  "audio/mpeg",
  "audio/mp4",
  "audio/ogg",
  "audio/wav",
  "audio/webm",
]);

export function isInlineMedia(mediaType: string): boolean {
  return INLINE_MEDIA_TYPES.has(mediaType);
}

export function isServedInline(mediaType: string): boolean {
  return isInlineImage(mediaType) || isInlineMedia(mediaType);
}

export const AttachmentDto = z.object({
  id: z.uuid(),
  name: z.string(),
  size: z.number().int().nonnegative(),
  mediaType: z.string(),
  width: z.number().int().positive().nullable(),
  height: z.number().int().positive().nullable(),
});
export type AttachmentDto = z.infer<typeof AttachmentDto>;

export function attachmentUrl(id: string): string {
  return `/api/files/${id}`;
}

export function attachmentThumbnailUrl(id: string): string {
  return `${attachmentUrl(id)}/thumbnail`;
}

export function attachmentDownloadUrl(id: string): string {
  return `${attachmentUrl(id)}?download=1`;
}

export const attachmentKinds = [
  "image",
  "video",
  "audio",
  "pdf",
  "text",
  "other",
] as const;
export const AttachmentKind = z.enum(attachmentKinds);
export type AttachmentKind = z.infer<typeof AttachmentKind>;

export type KnownAttachmentKind = Exclude<AttachmentKind, "other">;

export const ATTACHMENT_KIND_TYPES: Readonly<
  Record<
    KnownAttachmentKind,
    { types: readonly string[]; prefixes: readonly string[] }
  >
> = {
  image: { types: [...INLINE_IMAGE_TYPES], prefixes: [] },
  video: { types: [], prefixes: ["video/"] },
  audio: { types: [], prefixes: ["audio/"] },
  pdf: { types: ["application/pdf"], prefixes: [] },
  text: {
    types: [
      "application/json",
      "application/x-ndjson",
      "application/xml",
      "application/yaml",
      "application/toml",
      "application/javascript",
      "application/typescript",
      "application/sql",
      "application/x-sh",
    ],
    prefixes: ["text/"],
  },
};

const knownKinds = Object.keys(ATTACHMENT_KIND_TYPES) as KnownAttachmentKind[];

export function attachmentKind(mediaType: string): AttachmentKind {
  const type = mediaType.toLowerCase();
  return (
    knownKinds.find((kind) => {
      const { types, prefixes } = ATTACHMENT_KIND_TYPES[kind];
      return (
        types.includes(type) ||
        prefixes.some((prefix) => type.startsWith(prefix))
      );
    }) ?? "other"
  );
}
