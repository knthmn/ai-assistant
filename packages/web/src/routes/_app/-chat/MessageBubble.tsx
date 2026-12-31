import { useLingui } from "@lingui/react";
import { Trans, useLingui as useLinguiMacro } from "@lingui/react/macro";
import { cn } from "cn";
import {
  CircleCheckIcon,
  CopyIcon,
  EllipsisIcon,
  InfoIcon,
  type LucideIcon,
  ReplyIcon,
  SpoolIcon,
  SquareCheckIcon,
} from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";

import { Markdown } from "@/components/Markdown";
import {
  HighlightedText,
  type SearchHighlight,
} from "@/components/SearchMatches";
import { Button } from "@/components/ui/button";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "@/components/ui/menu";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import type { AttachmentDto } from "@/definitions/attachment.defn";
import type { MessageDto } from "@/definitions/message.defn";
import { filesOutsideText } from "@/lib/markdownImages";

import { LinkPreviewCard } from "./LinkPreviewCard";
import { useOpenMedia } from "./mediaViewerControls";
import { MessageFiles, PendingFiles } from "./MessageFiles";
import { MessageQuote } from "./MessageQuote";
import type { PendingMessage } from "./usePendingMessages";
import { type SwipeHandlers, useSwipeReply } from "./useSwipeReply";

const FOCUS_CLASS =
  "rounded-lg outline-none focus:outline-2 focus:outline-offset-4 focus:outline-ring";
const PRESS_CLASS =
  "data-pressing:select-none data-pressing:[-webkit-touch-callout:none]";
const HIGHLIGHT_CLASS =
  "rounded-lg ring-2 ring-ring/60 ring-offset-4 ring-offset-background";
const SWIPE_CLASS =
  "touch-pan-y touch-pinch-zoom transition-[translate] duration-200 ease-out data-swiping:transition-none motion-reduce:transition-none";

export function MessageBubble({
  message,
  showRead = false,
  highlighted = false,
  searchHighlight,
  toolbarTabbable = false,
  onToolbarFocus,
  onMove,
  onReply,
  onSelect,
  onInfo,
}: {
  onToolbarFocus?: ((messageId: string) => void) | undefined;
  message: MessageDto;
  showRead?: boolean;
  highlighted?: boolean;
  searchHighlight?: SearchHighlight | undefined;
  toolbarTabbable?: boolean;
  onMove?: ((message: MessageDto) => void) | undefined;
  onReply?: ((message: MessageDto) => void) | undefined;
  onSelect?: ((message: MessageDto) => void) | undefined;
  onInfo?: ((message: MessageDto) => void) | undefined;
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
  const [menuOpen, setMenuOpen] = useState(false);
  const articleRef = useRef<HTMLElement>(null);
  const longPress = useLongPress(() => {
    setMenuOpen(true);
  });
  const swipeIconRef = useRef<HTMLSpanElement>(null);
  const reply =
    onReply === undefined
      ? undefined
      : () => {
          onReply(message);
        };
  const swipe = useSwipeReply(reply, swipeIconRef);
  const canCopy =
    message.text !== "" &&
    (onReply !== undefined ||
      onMove !== undefined ||
      onSelect !== undefined ||
      onInfo !== undefined);
  const actions: MessageAction[] = [
    ...(reply === undefined
      ? []
      : [{ label: t`Reply`, icon: ReplyIcon, onSelect: reply }]),
    ...(canCopy
      ? [
          {
            label: t`Copy`,
            icon: CopyIcon,
            onSelect: () => {
              void navigator.clipboard.writeText(message.text).then(
                () => {
                  toast.success(t`Message copied.`);
                },
                () => {
                  toast.error(t`Could not copy the message.`);
                },
              );
            },
          },
        ]
      : []),
    ...(onMove === undefined
      ? []
      : [
          {
            label: t`Move to thread`,
            icon: SpoolIcon,
            onSelect: () => {
              onMove(message);
            },
          },
        ]),
  ];
  const moreActions: MessageAction[] = [
    ...(onSelect === undefined
      ? []
      : [
          {
            label: t`Select`,
            icon: SquareCheckIcon,
            onSelect: () => {
              onSelect(message);
            },
          },
        ]),
    ...(onInfo === undefined
      ? []
      : [
          {
            label: t`Info`,
            icon: InfoIcon,
            onSelect: () => {
              onInfo(message);
            },
          },
        ]),
  ];
  const hasActions = actions.length + moreActions.length > 0;
  const toolbar = hasActions && (
    <>
      <MessageToolbar
        tabbable={toolbarTabbable}
        onFocus={() => {
          onToolbarFocus?.(message.id);
        }}
        actions={actions}
        moreActions={moreActions}
      />
      <Menu open={menuOpen} onOpenChange={setMenuOpen}>
        <MenuPopup
          anchor={articleRef}
          align="center"
          aria-label={t`Message actions`}
        >
          {[...actions, ...moreActions].map((action) => (
            <MenuItem key={action.label} onClick={action.onSelect}>
              <action.icon aria-hidden />
              {action.label}
            </MenuItem>
          ))}
        </MenuPopup>
      </Menu>
    </>
  );
  const details = (
    <div className="relative flex w-fit items-center gap-1.5 text-xs text-muted-foreground">
      <time dateTime={message.createdAt.toISOString()}>
        {new Intl.DateTimeFormat(i18n.locale, { timeStyle: "short" }).format(
          message.createdAt,
        )}
      </time>
      {message.editedAt !== null && <EditedTag editedAt={message.editedAt} />}
      {showRead && (
        <span className="shrink-0">
          <CircleCheckIcon aria-hidden className="size-3.5" />
          <span className="sr-only">
            <Trans>Read</Trans>
          </span>
        </span>
      )}
      {hasActions && (
        <div
          className={cn(
            "absolute top-1/2 z-10 -translate-y-1/2",
            message.author === "user" ? "end-full me-1" : "start-full ms-1",
          )}
        >
          {toolbar}
        </div>
      )}
    </div>
  );
  const swipeIcon = swipe !== undefined && (
    <span
      ref={swipeIconRef}
      aria-hidden
      className="pointer-events-none absolute top-1/2 left-0 flex size-8 -translate-x-full -translate-y-1/2 items-center justify-center rounded-full bg-muted text-muted-foreground opacity-0"
    >
      <ReplyIcon className="size-4" />
    </span>
  );
  const articleProps = {
    ref: articleRef,
    ...withSwipe(hasActions ? longPress : {}, swipe),
  };
  const quote = message.replyTo !== null && (
    <MessageQuote quote={message.replyTo} />
  );

  if (message.author === "assistant") {
    return (
      <article
        data-message-id={message.id}
        {...articleProps}
        className={cn(
          "group relative flex flex-col gap-1.5",
          PRESS_CLASS,
          FOCUS_CLASS,
          swipe !== undefined && SWIPE_CLASS,
          (highlighted || menuOpen) && HIGHLIGHT_CLASS,
        )}
      >
        <span className="sr-only">
          <Trans>The assistant said:</Trans>
        </span>
        {swipeIcon}
        {quote !== false && (
          <div className="flex max-w-[85%] justify-start">{quote}</div>
        )}
        <Markdown
          id={message.id}
          text={message.text}
          files={message.files}
          onOpenFile={openMedia === undefined ? undefined : openFile}
          highlight={searchHighlight}
          className="leading-[1.6] [--bleed:1rem]"
        />
        {message.linkCard !== null && (
          <LinkPreviewCard card={message.linkCard} align="start" />
        )}
        <MessageFiles
          files={filesOutsideText(message.text, message.files)}
          align="start"
        />
        {details}
      </article>
    );
  }

  return (
    <UserBubble
      text={message.text}
      messageId={message.id}
      highlighted={highlighted || menuOpen}
      searchHighlight={searchHighlight}
      swipeable={swipe !== undefined}
      before={swipeIcon}
      quote={quote}
      attachments={<MessageFiles files={message.files} align="end" />}
      card={
        message.linkCard !== null && (
          <LinkPreviewCard card={message.linkCard} align="end" />
        )
      }
      articleProps={articleProps}
    >
      {details}
    </UserBubble>
  );
}

function EditedTag({ editedAt }: { editedAt: Date }) {
  const { i18n } = useLingui();
  const at = new Intl.DateTimeFormat(i18n.locale, {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(editedAt);
  return (
    <Tooltip>
      <TooltipTrigger render={<span />}>
        <Trans>Edited</Trans>
        <span className="sr-only">
          {" "}
          <time dateTime={editedAt.toISOString()}>{at}</time>
        </span>
      </TooltipTrigger>
      <TooltipContent>
        <Trans>
          Edited <time dateTime={editedAt.toISOString()}>{at}</time>
        </Trans>
      </TooltipContent>
    </Tooltip>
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
      quote={
        message.replyTo !== null && <MessageQuote quote={message.replyTo} />
      }
      attachments={<PendingFiles files={message.files} />}
    >
      <span className="flex items-center gap-2 text-xs">
        <span role="status" className="text-destructive">
          {failed && <Trans>Your message was not sent.</Trans>}
        </span>
        {failed ? (
          <>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="text-primary"
              onClick={onRetry}
            >
              <Trans>Retry</Trans>
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="-me-3"
              onClick={onDiscard}
            >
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
  searchHighlight,
  swipeable = false,
  className,
  before,
  quote,
  attachments,
  card,
  articleProps,
  children,
}: {
  swipeable?: boolean;
  before?: React.ReactNode;
  quote?: React.ReactNode;
  card?: React.ReactNode;
  articleProps?: React.HTMLAttributes<HTMLElement> & {
    ref?: React.Ref<HTMLElement>;
  };
  text: string;
  messageId?: string;
  highlighted?: boolean;
  searchHighlight?: SearchHighlight | undefined;
  className?: string;
  attachments: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <article
      data-message-id={messageId}
      {...articleProps}
      className={cn(
        "group relative flex flex-col items-end gap-1.5",
        PRESS_CLASS,
        FOCUS_CLASS,
        swipeable && SWIPE_CLASS,
        highlighted && HIGHLIGHT_CLASS,
      )}
    >
      <span className="sr-only">
        <Trans>You said:</Trans>
      </span>
      {before}
      <div
        className={cn(
          "flex max-w-[min(88%,40rem)] min-w-0 flex-col items-end gap-1.5",
          className,
        )}
      >
        {text === "" ? (
          quote
        ) : (
          <div className="flex max-w-full min-w-0 flex-col gap-2 rounded-xl rounded-br-sm bg-secondary px-3.5 py-2 text-foreground">
            {quote}
            <p className="break-words whitespace-pre-wrap">
              <HighlightedText text={text} highlight={searchHighlight} />
            </p>
          </div>
        )}
        {attachments}
        {card}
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
    onTouchEnd: (event) => {
      if (fired.current) event.preventDefault();
    },
  };
}

function withSwipe(
  handlers: React.HTMLAttributes<HTMLElement>,
  swipe: SwipeHandlers | undefined,
): React.HTMLAttributes<HTMLElement> {
  if (swipe === undefined) return handlers;
  return {
    ...handlers,
    onPointerDown: (event) => {
      handlers.onPointerDown?.(event);
      swipe.onPointerDown(event);
    },
    onPointerMove: (event) => {
      handlers.onPointerMove?.(event);
      swipe.onPointerMove(event);
    },
    onPointerUp: (event) => {
      handlers.onPointerUp?.(event);
      swipe.onPointerUp(event);
    },
    onPointerCancel: (event) => {
      handlers.onPointerCancel?.(event);
      swipe.onPointerCancel(event);
    },
    onClickCapture: swipe.onClickCapture,
  };
}

interface MessageAction {
  label: string;
  icon: LucideIcon;
  onSelect: () => void;
}

function siblingButton(
  toolbar: HTMLElement,
  key: string,
): HTMLElement | undefined {
  const buttons = Array.from(
    toolbar.querySelectorAll<HTMLElement>(":scope > button"),
  );
  const index = buttons.findIndex(
    (button) => button === document.activeElement,
  );
  if (index === -1) return undefined;
  if (key === "ArrowRight") return buttons[(index + 1) % buttons.length];
  if (key === "ArrowLeft") return buttons.at(index - 1);
  if (key === "Home") return buttons[0];
  if (key === "End") return buttons.at(-1);
  return undefined;
}

function MessageToolbar({
  actions,
  moreActions,
  tabbable,
  onFocus,
}: {
  actions: MessageAction[];
  moreActions: MessageAction[];
  tabbable: boolean;
  onFocus: () => void;
}) {
  const { t } = useLinguiMacro();
  const moreLabel = t`More actions`;
  return (
    <div
      role="toolbar"
      tabIndex={-1}
      aria-label={t`Message actions`}
      onFocus={onFocus}
      onKeyDown={(event) => {
        if (event.defaultPrevented) return;
        const sibling = siblingButton(event.currentTarget, event.key);
        if (sibling !== undefined) {
          event.preventDefault();
          sibling.focus();
          return;
        }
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
      className="pointer-events-none flex items-center opacity-0 transition-opacity duration-100 group-hover:pointer-events-auto group-hover:opacity-100 group-has-[:focus-visible]:pointer-events-auto group-has-[:focus-visible]:opacity-100 has-data-popup-open:pointer-events-auto has-data-popup-open:opacity-100 motion-reduce:transition-none pointer-coarse:not-focus-within:sr-only"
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
      {moreActions.length > 0 && (
        <Menu>
          <Tooltip>
            <TooltipTrigger
              render={
                <MenuTrigger
                  render={
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon-adaptive"
                      tabIndex={tabbable && actions.length === 0 ? 0 : -1}
                      aria-label={moreLabel}
                    />
                  }
                />
              }
            >
              <EllipsisIcon aria-hidden />
            </TooltipTrigger>
            <TooltipContent>{moreLabel}</TooltipContent>
          </Tooltip>
          <MenuPopup>
            {moreActions.map((action) => (
              <MenuItem key={action.label} onClick={action.onSelect}>
                <action.icon aria-hidden />
                {action.label}
              </MenuItem>
            ))}
          </MenuPopup>
        </Menu>
      )}
    </div>
  );
}
