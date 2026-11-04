import * as z from "zod";

export const linkPreviewStatuses = [
  "pending",
  "ready",
  "none",
  "failed",
] as const;

export const LinkPreviewStatus = z.enum(linkPreviewStatuses);
export type LinkPreviewStatus = z.infer<typeof LinkPreviewStatus>;

export const LinkPreviewDto = z.object({
  id: z.uuid(),
  title: z.string(),
  description: z.string(),
  siteName: z.string(),
  image: z
    .object({
      width: z.number().int().positive(),
      height: z.number().int().positive(),
    })
    .nullable(),
});
export type LinkPreviewDto = z.infer<typeof LinkPreviewDto>;

export const LinkCardDto = z.object({
  url: z.string(),
  domain: z.string(),
  preview: LinkPreviewDto,
});
export type LinkCardDto = z.infer<typeof LinkCardDto>;

export function linkPreviewImageUrl(id: string): string {
  return `/api/link-previews/${id}/image`;
}
