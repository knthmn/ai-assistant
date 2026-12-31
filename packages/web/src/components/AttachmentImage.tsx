import type { ComponentProps } from "react";

import {
  type AttachmentDto,
  attachmentThumbnailUrl,
} from "@/definitions/attachment.defn";

export function AttachmentImage({
  file,
  alt,
  maxHeight,
}: {
  file: AttachmentDto;
  alt: string;
  maxHeight?: number | undefined;
}) {
  return (
    <img
      src={attachmentThumbnailUrl(file.id)}
      alt={alt}
      loading="lazy"
      {...(maxHeight === undefined
        ? rowLayout(file)
        : singleLayout(file, maxHeight))}
    />
  );
}

function rowLayout({ width, height }: AttachmentDto): ComponentProps<"img"> {
  return {
    ...(width !== null && height !== null ? { width, height } : {}),
    className:
      "h-26 w-auto max-w-full min-w-11 rounded-md object-cover outline-1 -outline-offset-1 outline-media-edge md:h-44",
  };
}

function singleLayout(
  { width, height }: AttachmentDto,
  maxHeight: number,
): ComponentProps<"img"> {
  return {
    ...(width !== null && height !== null
      ? {
          width,
          height,
          style: { width: Math.min(width, (maxHeight * width) / height) },
        }
      : { style: { maxHeight } }),
    className:
      "h-auto max-w-full rounded-xl outline-1 -outline-offset-1 outline-media-edge",
  };
}
