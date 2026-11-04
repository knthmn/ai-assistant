import { useLingui } from "@lingui/react";
import { Trans, useLingui as useLinguiMacro } from "@lingui/react/macro";
import { cn } from "cn";
import { CircleCheckIcon, type LucideIcon, SpoolIcon } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";

import { AttachmentImageLink } from "@/components/AttachmentImageLink";
import { Markdown } from "@/components/Markdown";
import { AudioPlayer, VideoPlayer } from "@/components/MediaPlayer";
import { Button } from "@/components/ui/button";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import {
  type AttachmentDto,
  attachmentUrl,
  isInlineImage,
  isInlineMedia,
} from "@/definitions/attachment.defn";
import type { MessageDto } from "@/definitions/message.defn";
import { filesOutsideText } from "@/lib/markdownImages";

import { FileChip } from "./FileChip";
import { LinkPreviewCard } from "./LinkPreviewCard";
import { useOpenMedia } from "./mediaViewerControls";
import type { PendingMessage } from "./usePendingMessages";

const FOCUS_CLASS =
  "rounded-lg outline-none focus:outline-2 focus:outline-offset-4 focus:outline-ring";
const PRESS_CLASS =
  "data-pressing:select-none data-pressing:[-webkit-touch-callout:none]";
const HIGHLIGHT_CLASS =
  "rounded-lg ring-2 ring-ring/60 ring-offset-4 ring-offset-background";

export function MessageBubble({
  message,
  showTime = true,
  showRead = false,
  highlighted = false,
  toolbarTabbable = false,
  onToolbarFocus,
  onMove,
}: {
  onToolbarFocus?: ((messageId: string) => void) | undefined;
  message: MessageDto;
  showTime?: boolean;
  showRead?: boolean;
  highlighted?: boolean;
  toolbarTabbable?: boolean;
  onMove?: ((message: MessageDto) => void) | undefined;
}) {
  const { i18n } = useLingui();
  const { t } = useLinguiMacro();
  const openMedia = useOpenMedia();
  const openFile = useCallback(
    (file: AttachmentDto) => {
      openMedia?.(file.id);
    },
    [openMedia],
  );
  const time = showTime && (
    <time
      dateTime={message.createdAt.toISOString()}
      className="text-xs text-muted-foreground"
    >
      {new Intl.DateTimeFormat(i18n.locale, { timeStyle: "short" }).format(
        message.createdAt,
      )}
    </time>
  );
  const [pressed, setPressed] = useState(false);
  const articleRef = useRef<HTMLElement>(null);
  const longPress = useLongPress(() => {
    setPressed(true);
  });
  useEffect(() => {
    if (!pressed) return;
    function dismiss(event: PointerEvent) {
      if (!articleRef.current?.contains(event.target as Node)) {
        setPressed(false);
      }
    }
    document.addEventListener("pointerdown", dismiss);
    return () => {
      document.removeEventListener("pointerdown", dismiss);
    };
  }, [pressed]);
  const toolbar = onMove !== undefined && (
    <MessageToolbar
      shown={pressed}
      tabbable={toolbarTabbable}
      onFocus={() => {
        onToolbarFocus?.(message.id);
      }}
      actions={[
        {
          label: t`Move to thread`,
          icon: SpoolIcon,
          onSelect: () => {
            setPressed(false);
            onMove(message);
          },
        },
      ]}
    />
  );
  const articleProps = {
    ref: articleRef,
    ...(onMove === undefined ? {} : longPress),
  };

  if (message.author === "assistant") {
    return (
      <article
        data-message-id={message.id}
        {...articleProps}
        className={cn(
          "group relative flex flex-col gap-1",
          PRESS_CLASS,
          FOCUS_CLASS,
          highlighted && HIGHLIGHT_CLASS,
        )}
      >
        <span className="sr-only">
          <Trans>The assistant said:</Trans>
        </span>
        <Markdown
          id={message.id}
          text={message.text}
          files={message.files}
          onOpenFile={openMedia === undefined ? undefined : openFile}
        />
        {message.linkCard !== null && (
          <LinkPreviewCard card={message.linkCard} align="start" />
        )}
        <StoredAttachments
          files={filesOutsideText(message.text, message.files)}
          align="start"
        />
        {time}
        {toolbar}
      </article>
    );
  }

  return (
    <UserBubble
      text={message.text}
      messageId={message.id}
      highlighted={highlighted}
      attachments={<StoredAttachments files={message.files} align="end" />}
      card={
        message.linkCard !== null && (
          <LinkPreviewCard card={message.linkCard} align="end" />
        )
      }
      toolbar={toolbar}
      articleProps={articleProps}
      marker={
        showRead && (
          <span className="mb-1 shrink-0">
            <CircleCheckIcon
              aria-hidden
              className="size-4 fill-muted-foreground stroke-background"
            />
            <span className="sr-only">
              <Trans>Read</Trans>
            </span>
          </span>
        )
      }
    >
      {time}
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
  card,
  toolbar,
  articleProps,
  marker,
  children,
}: {
  card?: React.ReactNode;
  toolbar?: React.ReactNode;
  marker?: React.ReactNode;
  articleProps?: React.HTMLAttributes<HTMLElement> & {
    ref?: React.Ref<HTMLElement>;
  };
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
      {...articleProps}
      className={cn(
        "group flex flex-col items-end gap-1",
        PRESS_CLASS,
        FOCUS_CLASS,
        highlighted && HIGHLIGHT_CLASS,
      )}
    >
      <span className="sr-only">
        <Trans>You said:</Trans>
      </span>
      <div className="flex max-w-[85%] flex-row-reverse items-end gap-1.5">
        <div className="relative flex min-w-0 flex-col items-end gap-1">
          {attachments}
          {text !== "" && (
            <p
              className={cn(
                "rounded-2xl rounded-br-none bg-muted px-4 py-2.5 break-words whitespace-pre-wrap text-foreground",
                className,
              )}
            >
              {text}
            </p>
          )}
          {card}
          {toolbar}
        </div>
        {marker}
      </div>
      {children}
    </article>
  );
}

const LONG_PRESS_MS = 500;
const LONG_PRESS_SLOP_PX = 10;

function useLongPress(
  onLongPress: () => void,
): React.HTMLAttributes<HTMLElement> {
  const press = useRef<{ timer: number; x: number; y: number } | undefined>(
    undefined,
  );
  const pressed = useRef<HTMLElement | undefined>(undefined);
  const fired = useRef(false);
  useEffect(
    () => () => {
      if (press.current !== undefined) window.clearTimeout(press.current.timer);
    },
    [],
  );
  function cancel() {
    pressed.current?.removeAttribute("data-pressing");
    pressed.current = undefined;
    if (press.current === undefined) return;
    window.clearTimeout(press.current.timer);
    press.current = undefined;
  }
  return {
    onPointerDown: (event) => {
      fired.current = false;
      if (event.pointerType !== "touch") return;
      if ((event.target as Element).closest("a, button") !== null) return;
      cancel();
      const element = event.currentTarget;
      element.setAttribute("data-pressing", "");
      pressed.current = element;
      press.current = {
        x: event.clientX,
        y: event.clientY,
        timer: window.setTimeout(() => {
          press.current = undefined;
          fired.current = true;
          onLongPress();
        }, LONG_PRESS_MS),
      };
    },
    onContextMenu: (event) => {
      if (press.current !== undefined || fired.current) {
        event.preventDefault();
        cancel();
        fired.current = true;
        onLongPress();
      }
    },
    onPointerMove: (event) => {
      const start = press.current;
      if (
        start !== undefined &&
        Math.hypot(event.clientX - start.x, event.clientY - start.y) >
          LONG_PRESS_SLOP_PX
      ) {
        cancel();
      }
    },
    onPointerUp: cancel,
    onPointerCancel: cancel,
  };
}

interface MessageAction {
  label: string;
  icon: LucideIcon;
  onSelect: () => void;
}

function MessageToolbar({
  actions,
  shown,
  tabbable,
  onFocus,
}: {
  actions: MessageAction[];
  shown: boolean;
  tabbable: boolean;
  onFocus: () => void;
}) {
  const { t } = useLinguiMacro();
  return (
    <div
      role="toolbar"
      tabIndex={-1}
      aria-label={t`Message actions`}
      data-shown={shown || undefined}
      onFocus={onFocus}
      onKeyDown={(event) => {
        const step =
          event.key === "ArrowUp" ? -1 : event.key === "ArrowDown" ? 1 : 0;
        if (step === 0) return;
        const toolbars = Array.from(
          event.currentTarget
            .closest("section")
            ?.querySelectorAll<HTMLElement>('[role="toolbar"]') ?? [],
        );
        const next = toolbars[toolbars.indexOf(event.currentTarget) + step];
        const button = next?.querySelector<HTMLElement>("button");
        if (button === null || button === undefined) return;
        event.preventDefault();
        button.focus();
      }}
      className="pointer-events-none absolute end-0 -top-5 z-10 flex items-center rounded-full bg-card p-0.5 opacity-0 shadow-md transition-opacity duration-100 group-focus-within:pointer-events-auto group-focus-within:opacity-100 group-hover:pointer-events-auto group-hover:opacity-100 data-shown:pointer-events-auto data-shown:opacity-100 motion-reduce:transition-none"
    >
      {actions.map((action, index) => (
        <Tooltip key={action.label}>
          <TooltipTrigger
            render={
              <Button
                type="button"
                variant="ghost"
                size="icon-adaptive"
                tabIndex={tabbable && index === 0 ? 0 : -1}
                aria-label={action.label}
                onClick={action.onSelect}
              />
            }
          >
            <action.icon aria-hidden />
          </TooltipTrigger>
          <TooltipContent>{action.label}</TooltipContent>
        </Tooltip>
      ))}
    </div>
  );
}

function StoredAttachments({
  files,
  align,
}: {
  files: AttachmentDto[];
  align: "start" | "end";
}) {
  const openMedia = useOpenMedia();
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
            <AttachmentImageLink
              file={file}
              alt={file.name}
              variant="attachment"
              onOpen={
                openMedia === undefined
                  ? undefined
                  : () => {
                      openMedia(file.id);
                    }
              }
            />
          ) : (
            <div
              className={cn(
                "flex flex-col gap-1",
                align === "end" ? "items-end" : "items-start",
              )}
            >
              {isInlineMedia(file.mediaType) &&
                (file.mediaType.startsWith("video/") ? (
                  <VideoPlayer
                    src={attachmentUrl(file.id)}
                    label={file.name}
                    className="aspect-video w-80 max-w-full rounded-xl bg-muted outline-1 -outline-offset-1 outline-media-edge"
                  />
                ) : (
                  <AudioPlayer
                    src={attachmentUrl(file.id)}
                    label={file.name}
                    className="w-72 max-w-full"
                  />
                ))}
              <FileChip
                name={file.name}
                size={file.size}
                mediaType={file.mediaType}
                href={attachmentUrl(file.id)}
                onOpen={
                  openMedia === undefined
                    ? undefined
                    : () => {
                        openMedia(file.id);
                      }
                }
              />
            </div>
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
  if (files.length === 0) return null;

  return (
    <ul
      className={cn("flex max-w-[85%] flex-wrap justify-end gap-2", className)}
    >
      {files.map((file, index) => (
        <li
          key={`${String(index)}:${file.name}`}
          className="max-w-full min-w-0"
        >
          <FileChip name={file.name} size={file.size} mediaType={file.type} />
        </li>
      ))}
    </ul>
  );
}
