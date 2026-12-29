import { Trans } from "@lingui/react/macro";
import { cn } from "cn";
import { useState } from "react";

import {
  type LinkCardDto,
  linkPreviewImageUrl,
} from "@/definitions/linkPreview.defn";

export function LinkPreviewCard({
  card,
  align,
}: {
  card: LinkCardDto;
  align: "start" | "end";
}) {
  const { preview, domain } = card;
  const [imageFailed, setImageFailed] = useState(false);
  const site =
    preview.siteName === "" || preview.siteName.toLowerCase() === domain
      ? domain
      : `${preview.siteName}, ${domain}`;
  return (
    <a
      href={card.url}
      target="_blank"
      rel="noopener noreferrer"
      data-link-preview=""
      className={cn(
        "flex w-lg max-w-full overflow-hidden rounded-lg border focus-ring outline-none hover:bg-muted",
        align === "end" ? "self-end" : "self-start",
      )}
    >
      <span className="flex min-w-0 flex-1 flex-col justify-center gap-0.5 px-3 py-2.5">
        <span className="line-clamp-2 text-sm font-medium break-words">
          {preview.title === "" ? card.url : preview.title}
        </span>
        {preview.description !== "" && (
          <span className="line-clamp-3 text-sm break-words text-muted-foreground sm:line-clamp-2">
            {preview.description}
          </span>
        )}
        <span className="truncate text-xs text-muted-foreground">{site}</span>
        <span className="sr-only">
          <Trans>(opens in a new tab)</Trans>
        </span>
      </span>
      {preview.image !== null && !imageFailed && (
        <span className="relative w-20 shrink-0 sm:w-36">
          <img
            src={linkPreviewImageUrl(preview.id)}
            alt=""
            loading="lazy"
            draggable={false}
            onError={() => {
              setImageFailed(true);
            }}
            className="absolute inset-0 size-full bg-muted object-cover"
          />
        </span>
      )}
    </a>
  );
}
