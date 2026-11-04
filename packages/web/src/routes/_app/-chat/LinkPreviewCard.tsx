import { Trans } from "@lingui/react/macro";
import { cn } from "cn";
import { useState } from "react";

import {
  type LinkCardDto,
  linkPreviewImageUrl,
} from "@/definitions/linkPreview.defn";

const MIN_ASPECT_RATIO = 1;
const MAX_ASPECT_RATIO = 2;

export function LinkPreviewCard({
  card,
  align,
}: {
  card: LinkCardDto;
  align: "start" | "end";
}) {
  const { preview, domain } = card;
  const [imageFailed, setImageFailed] = useState(false);
  const image = imageFailed ? null : preview.image;
  const site =
    preview.siteName === "" || preview.siteName.toLowerCase() === domain
      ? domain
      : `${preview.siteName} · ${domain}`;
  return (
    <a
      href={card.url}
      target="_blank"
      rel="noopener noreferrer"
      data-link-preview=""
      className={cn(
        "flex w-80 max-w-full flex-col overflow-hidden rounded-xl bg-card shadow-sm ring-1 ring-foreground/10 focus-ring outline-none hover:bg-accent",
        align === "end" ? "self-end" : "self-start",
      )}
    >
      {image !== null && (
        <img
          src={linkPreviewImageUrl(preview.id)}
          alt=""
          width={image.width}
          height={image.height}
          loading="lazy"
          draggable={false}
          onError={() => {
            setImageFailed(true);
          }}
          style={{
            aspectRatio: Math.min(
              Math.max(image.width / image.height, MIN_ASPECT_RATIO),
              MAX_ASPECT_RATIO,
            ),
          }}
          className="h-auto w-full bg-muted object-cover"
        />
      )}
      <span className="flex min-w-0 flex-col gap-0.5 px-3 py-2.5">
        <span className="truncate text-xs text-muted-foreground">{site}</span>
        <span className="line-clamp-2 text-sm font-medium break-words">
          {preview.title === "" ? card.url : preview.title}
        </span>
        {preview.description !== "" && (
          <span className="line-clamp-2 text-xs break-words text-muted-foreground">
            {preview.description}
          </span>
        )}
        <span className="sr-only">
          <Trans>(opens in a new tab)</Trans>
        </span>
      </span>
    </a>
  );
}
