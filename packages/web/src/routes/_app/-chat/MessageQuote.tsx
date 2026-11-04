import { useLingui } from "@lingui/react/macro";
import { Link } from "@tanstack/react-router";
import { cn } from "cn";

import {
  attachmentThumbnailUrl,
  isInlineImage,
} from "@/definitions/attachment.defn";
import type { MessageQuoteDto } from "@/definitions/message.defn";
import { threadRefOf } from "@/definitions/thread.defn";

import { threadLocation } from "./chatView";
import { FileKindIcon } from "./FileKindIcon";

const QUOTE_CLASS =
  "flex min-w-0 items-center gap-2 rounded-lg border-s-2 border-primary bg-muted/60 py-1.5 ps-2.5 pe-3 text-sm";

export function QuoteContent({ quote }: { quote: MessageQuoteDto }) {
  const { t } = useLingui();
  const user = quote.author === "user";
  const author = user ? t`You` : t`Assistant`;
  const file = quote.file;
  const image = file !== null && isInlineImage(file.mediaType);
  return (
    <>
      {image ? (
        <img
          src={attachmentThumbnailUrl(file.id)}
          alt=""
          className="size-10 shrink-0 rounded-md object-cover outline-1 -outline-offset-1 outline-media-edge"
        />
      ) : null}
      <span className="flex min-w-0 flex-col text-start">
        <span aria-hidden className="text-xs font-medium text-primary">
          {author}
        </span>
        <span className="sr-only">
          {user ? t`In reply to you:` : t`In reply to the assistant:`}
        </span>{" "}
        {quote.excerpt !== "" ? (
          <span className="line-clamp-2 break-words text-muted-foreground">
            {quote.excerpt}
          </span>
        ) : file !== null ? (
          <span className="flex min-w-0 items-center gap-1 text-muted-foreground">
            {image ? null : (
              <FileKindIcon
                mediaType={file.mediaType}
                name={file.name}
                className="size-4 shrink-0"
              />
            )}
            <span title={file.name} className="truncate">
              {file.name}
            </span>
          </span>
        ) : null}
      </span>
    </>
  );
}

export function MessageQuote({
  quote,
  className,
}: {
  quote: MessageQuoteDto;
  className?: string;
}) {
  return (
    <Link
      {...threadLocation(threadRefOf(quote.threadId), quote.id)}
      className={cn(
        QUOTE_CLASS,
        "max-w-full focus-ring outline-none hover:bg-muted",
        className,
      )}
    >
      <QuoteContent quote={quote} />
    </Link>
  );
}

export function QuoteBar({
  quote,
  id,
}: {
  quote: MessageQuoteDto;
  id: string;
}) {
  return (
    <div id={id} className={cn(QUOTE_CLASS, "flex-1")}>
      <QuoteContent quote={quote} />
    </div>
  );
}
