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
  maxHeight: number;
}) {
  const { width, height } = file;
  const known = width !== null && height !== null;
  return (
    <img
      src={attachmentThumbnailUrl(file.id)}
      alt={alt}
      loading="lazy"
      {...(known
        ? {
            width,
            height,
            style: { width: Math.min(width, (maxHeight * width) / height) },
          }
        : { style: { maxHeight } })}
      className="h-auto max-w-full rounded-xl outline-1 -outline-offset-1 outline-media-edge"
    />
  );
}
