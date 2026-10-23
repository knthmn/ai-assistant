import { useLingui } from "@lingui/react";
import { Trans } from "@lingui/react/macro";
import { cn } from "cn";
import { FileIcon } from "lucide-react";

import { Markdown } from "@/components/Markdown";
import { Button } from "@/components/ui/button";
import {
  type AttachmentDto,
  attachmentUrl,
  isInlineImage,
} from "@/definitions/attachment.defn";
import type { MessageDto } from "@/definitions/message.defn";
import { formatFileSize } from "@/lib/formatFileSize";

import type { PendingMessage } from "./usePendingMessages";

const FOCUS_CLASS =
  "rounded-lg outline-none focus:outline-2 focus:outline-offset-4 focus:outline-ring";
const HIGHLIGHT_CLASS =
  "rounded-lg ring-2 ring-ring/60 ring-offset-4 ring-offset-background";

export function MessageBubble({
  message,
  highlighted = false,
}: {
  message: MessageDto;
  highlighted?: boolean;
}) {
  const { i18n } = useLingui();
  const time = new Intl.DateTimeFormat(i18n.locale, {
    timeStyle: "short",
  }).format(message.createdAt);

  if (message.author === "assistant") {
    return (
      <article
        data-message-id={message.id}
        className={cn(
          "flex flex-col gap-1",
          FOCUS_CLASS,
          highlighted && HIGHLIGHT_CLASS,
        )}
      >
        <span className="sr-only">
          <Trans>The assistant said:</Trans>
        </span>
        <Markdown id={message.id} text={message.text} />
        <StoredAttachments files={message.files} align="start" />
        <time
          dateTime={message.createdAt.toISOString()}
          className="text-xs text-muted-foreground"
        >
          {time}
        </time>
      </article>
    );
  }

  return (
    <UserBubble
      text={message.text}
      messageId={message.id}
      highlighted={highlighted}
      attachments={<StoredAttachments files={message.files} align="end" />}
    >
      <time
        dateTime={message.createdAt.toISOString()}
        className="text-xs text-muted-foreground"
      >
        {time}
      </time>
    </UserBubble>
  );
}

export function PendingBubble({
  message,
  onRetry,
  onDiscard,
}: {
  message: PendingMessage;
  onRetry: () => void;
  onDiscard: () => void;
}) {
  const failed = message.state === "failed";

  return (
    <UserBubble
      text={message.text}
      className={failed ? "" : "opacity-60"}
      attachments={
        <PendingAttachments
          files={message.files}
          className={failed ? "" : "opacity-60"}
        />
      }
    >
      <span className="flex items-center gap-2 text-xs">
        <span role="status" className="text-destructive">
          {failed && <Trans>Your message was not sent.</Trans>}
        </span>
        {failed ? (
          <>
            <Button type="button" variant="outline" size="sm" onClick={onRetry}>
              <Trans>Retry</Trans>
            </Button>
            <Button type="button" variant="ghost" size="sm" onClick={onDiscard}>
              <Trans>Discard</Trans>
            </Button>
          </>
        ) : (
          <span className="text-muted-foreground">
            <Trans>Sending…</Trans>
          </span>
        )}
      </span>
    </UserBubble>
  );
}

function UserBubble({
  text,
  messageId,
  highlighted = false,
  className,
  attachments,
  children,
}: {
  text: string;
  messageId?: string;
  highlighted?: boolean;
  className?: string;
  attachments: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <article
      data-message-id={messageId}
      className={cn(
        "flex flex-col items-end gap-1",
        FOCUS_CLASS,
        highlighted && HIGHLIGHT_CLASS,
      )}
    >
      <span className="sr-only">
        <Trans>You said:</Trans>
      </span>
      {attachments}
      {text !== "" && (
        <p
          className={cn(
            "max-w-[85%] rounded-2xl bg-muted px-4 py-2.5 break-words whitespace-pre-wrap text-foreground",
            className,
          )}
        >
          {text}
        </p>
      )}
      {children}
    </article>
  );
}

function StoredAttachments({
  files,
  align,
}: {
  files: AttachmentDto[];
  align: "start" | "end";
}) {
  const { i18n } = useLingui();
  if (files.length === 0) return null;

  return (
    <ul
      className={cn(
        "flex max-w-[85%] flex-wrap gap-2",
        align === "end" ? "justify-end" : "justify-start",
      )}
    >
      {files.map((file) => (
        <li key={file.id} className="max-w-full min-w-0">
          {isInlineImage(file.mediaType) ? (
            <a
              href={attachmentUrl(file.id)}
              target="_blank"
              rel="noopener"
              className="block rounded-xl outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
            >
              <img
                src={attachmentUrl(file.id)}
                alt={file.name}
                loading="lazy"
                className="max-h-80 max-w-full rounded-xl outline-1 -outline-offset-1 outline-black/10 dark:outline-white/10"
              />
            </a>
          ) : (
            <a
              href={attachmentUrl(file.id)}
              download={file.name}
              className="flex min-w-0 items-center gap-2 rounded-xl bg-card px-3 py-2 text-sm shadow-sm transition-[background-color] duration-100 outline-none hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/50"
            >
              <FileIcon className="size-5 shrink-0 text-muted-foreground" />
              <span className="min-w-0 break-all">{file.name}</span>
              <span className="shrink-0 whitespace-nowrap text-muted-foreground">
                {formatFileSize(file.size, i18n.locale)}
              </span>
            </a>
          )}
        </li>
      ))}
    </ul>
  );
}

function PendingAttachments({
  files,
  className,
}: {
  files: File[];
  className: string;
}) {
  const { i18n } = useLingui();
  if (files.length === 0) return null;

  return (
    <ul
      className={cn("flex max-w-[85%] flex-wrap justify-end gap-2", className)}
    >
      {files.map((file, index) => (
        <li
          key={`${String(index)}:${file.name}`}
          className="flex min-w-0 items-center gap-2 rounded-xl bg-card px-3 py-2 text-sm shadow-sm"
        >
          <FileIcon className="size-5 shrink-0 text-muted-foreground" />
          <span className="min-w-0 break-all">{file.name}</span>
          <span className="shrink-0 whitespace-nowrap text-muted-foreground">
            {formatFileSize(file.size, i18n.locale)}
          </span>
        </li>
      ))}
    </ul>
  );
}
