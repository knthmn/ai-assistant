import { cn } from "cn";

import { AttachmentImage } from "@/components/AttachmentImage";
import {
  type AttachmentDto,
  attachmentUrl,
} from "@/definitions/attachment.defn";
import { openOnPlainClick } from "@/lib/plainClick";

const variants = {
  attachment: { link: "block rounded-xl", maxHeight: 320 },
  row: { link: "block rounded-md", maxHeight: undefined },
  inline: { link: "inline-block max-w-full rounded-xl", maxHeight: 384 },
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
      className={cn("focus-ring outline-none", variants[variant].link)}
    >
      {image}
    </a>
  );
}
