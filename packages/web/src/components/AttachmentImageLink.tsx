import { cn } from "cn";

import { attachmentUrl } from "@/definitions/attachment.defn";
import { openOnPlainClick } from "@/lib/plainClick";

const variants = {
  attachment: { link: "block", image: "max-h-80" },
  inline: { link: "inline-block max-w-full", image: "max-h-96" },
};

export function AttachmentImageLink({
  fileId,
  alt,
  variant,
  linked = true,
  onOpen,
}: {
  fileId: string;
  alt: string;
  variant: keyof typeof variants;
  linked?: boolean;
  onOpen?: (() => void) | undefined;
}) {
  const image = (
    <img
      src={attachmentUrl(fileId)}
      alt={alt}
      loading="lazy"
      className={cn(
        "max-w-full rounded-xl outline-1 -outline-offset-1 outline-media-edge",
        variants[variant].image,
      )}
    />
  );
  if (!linked) return image;
  return (
    <a
      href={attachmentUrl(fileId)}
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
