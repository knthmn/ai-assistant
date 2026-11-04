import { cn } from "cn";

import { AttachmentImage } from "@/components/AttachmentImage";
import {
  type AttachmentDto,
  attachmentUrl,
} from "@/definitions/attachment.defn";
import { openOnPlainClick } from "@/lib/plainClick";

const variants = {
  attachment: { link: "block", maxHeight: 320 },
  inline: { link: "inline-block max-w-full", maxHeight: 384 },
};

export function AttachmentImageLink({
  file,
  alt,
  variant,
  linked = true,
  onOpen,
}: {
  file: AttachmentDto;
  alt: string;
  variant: keyof typeof variants;
  linked?: boolean;
  onOpen?: (() => void) | undefined;
}) {
  const image = (
    <AttachmentImage
      file={file}
      alt={alt}
      maxHeight={variants[variant].maxHeight}
    />
  );
  if (!linked) return image;
  return (
    <a
      href={attachmentUrl(file.id)}
      target="_blank"
      rel="noopener"
      onClick={openOnPlainClick(onOpen)}
      className={cn(
        "rounded-xl focus-ring outline-none",
        variants[variant].link,
      )}
    >
      {image}
    </a>
  );
}
