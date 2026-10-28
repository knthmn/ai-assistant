import { useLingui } from "@lingui/react";
import { Trans, useLingui as useLinguiMacro } from "@lingui/react/macro";
import { ArrowDownIcon } from "lucide-react";
import { Fragment, useEffect, useLayoutEffect, useRef, useState } from "react";

import { Button } from "@/components/ui/button";
import type { MessageDto } from "@/definitions/message.defn";
import type { ThreadSummaryDto } from "@/definitions/thread.defn";

import { type ScrollPosition, scrollPositions } from "./chatSession";
import { type TimelineItem, timelineItems } from "./chatView";
import { MessageBubble, PendingBubble } from "./MessageBubble";
import { readScrollPosition, restoreScrollPosition } from "./scrollAnchor";
import { ThreadCard } from "./ThreadCard";
import { dayKey, messageGroups } from "./threadData";
import type { PendingMessage } from "./usePendingMessages";

const NEAR_BOTTOM_PX = 80;
const HIGHLIGHT_MS = 2500;

function scrollToDistanceFromBottom(scroller: HTMLElement, distance: number) {
  scroller.scrollTop = scroller.scrollHeight - scroller.clientHeight - distance;
}

type ScrollState = {
  oldest: string | undefined;
  newest: string | undefined;
  lastPending: string | undefined;
  working: boolean;
  replyFailed: boolean;
  distanceFromBottom: number;
};

export function MessageList({
  messages,
  pending,
  working,
  replyFailed,
  hasOlder,
  olderFailed,
  loadingOlder,
  onLoadOlder,
  onRetry,
  onDiscard,
  onJumpToLatest,
  focusMessageId,
  onMessageFocused,
  bottomInset = 0,
  scrollKey,
  cards = [],
  emptyText,
  onMove,
  onLatestSeen,
  label,
}: {
  label?: string | undefined;
  messages: MessageDto[];
  pending: PendingMessage[];
  working: boolean;
  replyFailed: boolean;
  hasOlder: boolean;
  olderFailed: boolean;
  loadingOlder: boolean;
  onLoadOlder: () => void;
  onRetry: (message: PendingMessage) => void;
  onDiscard: (message: PendingMessage) => void;
  onJumpToLatest: () => void;
  focusMessageId?: string | undefined;
  onMessageFocused?: () => void;
  bottomInset?: number;
  scrollKey: string;
  cards?: readonly ThreadSummaryDto[];
  emptyText?: string | undefined;
  onMove?: ((message: MessageDto) => void) | undefined;
  onLatestSeen?: ((messageId: string) => void) | undefined;
}) {
  const { i18n } = useLingui();
  const { t } = useLinguiMacro();
  const scrollRef = useRef<HTMLElement>(null);
  const topRef = useRef<HTMLDivElement>(null);
  const nearBottom = useRef(true);
  const saveFrame = useRef<number | undefined>(undefined);
  const contentRef = useRef<HTMLDivElement>(null);
  const [toolbarChoice, setToolbarChoice] = useState<string>();
  const toolbarStop =
    toolbarChoice !== undefined &&
    messages.some((message) => message.id === toolbarChoice)
      ? toolbarChoice
      : messages.at(-1)?.id;

  const pinnedAnchor = useRef<ScrollPosition | undefined>(undefined);
  const pinnedTop = useRef(0);
  const previous = useRef<ScrollState | undefined>(undefined);
  const [showJump, setShowJump] = useState(false);
  const [highlightedId, setHighlightedId] = useState<string>();
  const [announcement, setAnnouncement] = useState({ key: 0, text: "" });
  function announce(text: string) {
    setAnnouncement((current) => ({ key: current.key + 1, text }));
  }
  const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const dateFormat = new Intl.DateTimeFormat(i18n.locale, {
    dateStyle: "full",
  });
  const entries = timelineEntries(
    timelineItems({ messages, threads: cards, hasOlder }),
    timeZone,
  );
  const oldest = messages[0]?.id;
  const newestMessage = messages.at(-1);
  const newest = newestMessage?.id;
  const lastPending = pending.at(-1)?.clientKey;

  useLayoutEffect(() => {
    const scroller = scrollRef.current;
    if (scroller === null) return;
    const before = previous.current;
    if (before === undefined) {
      const saved = scrollPositions.get(scrollKey);
      if (restoreScrollPosition(scroller, saved)) {
        pinnedAnchor.current = saved;
        pinnedTop.current = scroller.scrollTop;
        syncScrollState(scroller);
        if (!nearBottom.current) setShowJump(true);
      } else {
        scroller.scrollTop = scroller.scrollHeight;
      }
    } else if (before.oldest !== oldest && before.newest === newest) {
      pinnedAnchor.current = undefined;
      scrollToDistanceFromBottom(scroller, before.distanceFromBottom);
    } else if (
      nearBottom.current ||
      (lastPending !== undefined && before.lastPending !== lastPending)
    ) {
      pinnedAnchor.current = undefined;
      scroller.scrollTop = scroller.scrollHeight;
      nearBottom.current = true;
    } else if (
      before.newest !== newest ||
      before.working !== working ||
      before.replyFailed !== replyFailed
    ) {
      setShowJump(true);
    }
    if (
      before !== undefined &&
      newest !== undefined &&
      before.newest !== newest &&
      newestMessage?.author === "assistant"
    ) {
      const text =
        scroller.querySelector(`[data-markdown-id="${newest}"]`)?.textContent ??
        "";
      const names = newestMessage.files.map((file) => file.name).join(", ");
      announce(names === "" ? text : `${text} ${t`Attached files: ${names}`}`);
    }
    if (nearBottom.current && newest !== undefined) onLatestSeen?.(newest);
    previous.current = {
      oldest,
      newest,
      lastPending,
      working,
      replyFailed,
      distanceFromBottom:
        scroller.scrollHeight - scroller.clientHeight - scroller.scrollTop,
    };
  }, [
    oldest,
    newest,
    newestMessage,
    lastPending,
    working,
    replyFailed,
    t,
    scrollKey,
    onLatestSeen,
  ]);

  function syncScrollState(scroller: HTMLElement) {
    const distance =
      scroller.scrollHeight - scroller.clientHeight - scroller.scrollTop;
    nearBottom.current = distance < NEAR_BOTTOM_PX;
    if (previous.current !== undefined) {
      previous.current = { ...previous.current, distanceFromBottom: distance };
    }
  }

  useLayoutEffect(() => {
    const scroller = scrollRef.current;
    if (scroller === null || !nearBottom.current) return;
    scroller.scrollTop = scroller.scrollHeight;
  }, [bottomInset]);

  useLayoutEffect(() => {
    const scroller = scrollRef.current;
    if (scroller === null || focusMessageId === undefined) return;
    const target = scroller.querySelector(
      `[data-message-id="${CSS.escape(focusMessageId)}"]`,
    );
    if (!(target instanceof HTMLElement)) return;
    pinnedAnchor.current = undefined;
    target.scrollIntoView({ block: "center" });
    target.tabIndex = -1;
    target.addEventListener(
      "blur",
      () => {
        target.removeAttribute("tabindex");
      },
      { once: true },
    );
    target.focus({ preventScroll: true });
    syncScrollState(scroller);
    setShowJump(!nearBottom.current);
    setHighlightedId(focusMessageId);
    onMessageFocused?.();
  }, [focusMessageId, messages, onMessageFocused]);

  useEffect(() => {
    if (highlightedId === undefined) return;
    const timer = setTimeout(() => {
      setHighlightedId(undefined);
    }, HIGHLIGHT_MS);
    return () => {
      clearTimeout(timer);
    };
  }, [highlightedId]);

  useEffect(() => {
    const top = topRef.current;
    if (top === null || !hasOlder || olderFailed) return;
    const observer = new IntersectionObserver(([entry]) => {
      if (entry?.isIntersecting === true) onLoadOlder();
    });
    observer.observe(top);
    return () => {
      observer.disconnect();
    };
  }, [hasOlder, olderFailed, onLoadOlder]);

  function savePosition(scroller: HTMLElement) {
    scrollPositions.set(
      scrollKey,
      readScrollPosition(scroller, nearBottom.current),
    );
  }

  function handleScroll() {
    const scroller = scrollRef.current;
    if (scroller === null || previous.current === undefined) return;
    syncScrollState(scroller);
    if (nearBottom.current && newest !== undefined) onLatestSeen?.(newest);
    if (Math.abs(scroller.scrollTop - pinnedTop.current) > 1) {
      pinnedAnchor.current = undefined;
    }
    if (nearBottom.current) setShowJump(false);
    saveFrame.current ??= requestAnimationFrame(() => {
      saveFrame.current = undefined;
      savePosition(scroller);
    });
  }

  useLayoutEffect(() => {
    const scroller = scrollRef.current;
    return () => {
      if (saveFrame.current === undefined || scroller === null) return;
      cancelAnimationFrame(saveFrame.current);
      saveFrame.current = undefined;
      savePosition(scroller);
    };
  });

  useEffect(() => {
    const scroller = scrollRef.current;
    const content = contentRef.current;
    if (scroller === null || content === null) return;
    const observer = new ResizeObserver(() => {
      const anchor = pinnedAnchor.current;
      if (anchor !== undefined) {
        restoreScrollPosition(scroller, anchor);
        pinnedTop.current = scroller.scrollTop;
      } else if (nearBottom.current) {
        scroller.scrollTop = scroller.scrollHeight;
      }
    });
    observer.observe(content);
    const release = () => {
      pinnedAnchor.current = undefined;
    };
    const inputs = [
      "wheel",
      "touchstart",
      "pointerdown",
      "keydown",
      "focusin",
    ] as const;
    for (const type of inputs) {
      scroller.addEventListener(type, release, { passive: true });
    }
    return () => {
      observer.disconnect();
      for (const type of inputs) scroller.removeEventListener(type, release);
    };
  }, []);

  function jumpToLatest() {
    const scroller = scrollRef.current;
    if (scroller === null) return;
    pinnedAnchor.current = undefined;
    const reduceMotion = window.matchMedia(
      "(prefers-reduced-motion: reduce)",
    ).matches;
    scroller.scrollTo({
      top: scroller.scrollHeight,
      behavior: reduceMotion ? "auto" : "smooth",
    });
    setShowJump(false);
    onJumpToLatest();
  }

  return (
    <div className="relative min-h-0 flex-1">
      <section
        ref={scrollRef}
        onScroll={handleScroll}
        // eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex
        tabIndex={0}
        aria-label={label ?? t`Messages`}
        style={{
          maskImage: `linear-gradient(to bottom, transparent, black var(--top-fade), black calc(100% - ${String(bottomInset / 2)}px), transparent), linear-gradient(black, black)`,
          maskSize: "calc(100% - 1rem) 100%, 1rem 100%",
          maskPosition: "left top, right top",
          maskRepeat: "no-repeat",
        }}
        className="relative h-full overflow-y-auto overscroll-contain focus-ring outline-none [--top-fade:1rem] focus-visible:ring-inset"
      >
        <div
          ref={contentRef}
          className="mx-auto flex max-w-4xl flex-col gap-5 px-4 pt-4 pb-4 md:px-6"
        >
          <div ref={topRef} aria-hidden />
          <div role="status">
            {olderFailed &&
              (loadingOlder ? (
                <p className="text-center text-sm text-muted-foreground">
                  <Trans>Loading older messages…</Trans>
                </p>
              ) : (
                <div className="flex items-center justify-center gap-2 text-sm text-destructive">
                  <Trans>Could not load older messages.</Trans>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => {
                      scrollRef.current?.focus();
                      onLoadOlder();
                    }}
                  >
                    <Trans>Try again</Trans>
                  </Button>
                </div>
              ))}
          </div>
          {entries.length === 0 && pending.length === 0 && (
            <p className="py-12 text-center text-muted-foreground">
              {emptyText ?? (
                <Trans>No messages yet. Send a message to start.</Trans>
              )}
            </p>
          )}
          {entries.map((entry) =>
            entry.type === "card" ? (
              <ThreadCard
                key={`card:${entry.thread.id}`}
                thread={entry.thread}
              />
            ) : (
              <Fragment key={entry.messages[0]?.id}>
                {entry.newDay && entry.messages[0] !== undefined && (
                  <p className="text-center text-xs font-medium text-muted-foreground">
                    {dateFormat.format(entry.messages[0].createdAt)}
                  </p>
                )}
                <div className="flex flex-col gap-2">
                  {entry.messages.map((message, position) => (
                    <MessageBubble
                      key={message.id}
                      message={message}
                      showTime={position === entry.messages.length - 1}
                      highlighted={message.id === highlightedId}
                      toolbarTabbable={message.id === toolbarStop}
                      onToolbarFocus={setToolbarChoice}
                      onMove={onMove}
                    />
                  ))}
                </div>
              </Fragment>
            ),
          )}
          {pending.map((message) => (
            <PendingBubble
              key={message.clientKey}
              message={message}
              onRetry={() => {
                onRetry(message);
              }}
              onDiscard={() => {
                onDiscard(message);
              }}
            />
          ))}
        </div>
        <div role="status" className="mx-auto max-w-4xl px-4 pb-6 text-sm">
          {working ? (
            <p className="text-muted-foreground motion-safe:animate-pulse">
              <Trans>Thinking…</Trans>
            </p>
          ) : replyFailed ? (
            <p className="text-destructive">
              <Trans>
                The assistant could not reply. Check the server log.
              </Trans>
            </p>
          ) : null}
        </div>
        <div aria-hidden style={{ height: bottomInset }} />
        <div aria-live="polite" className="sr-only">
          <p key={announcement.key}>{announcement.text}</p>
        </div>
      </section>
      {showJump && (
        <Button
          type="button"
          variant="floating"
          onClick={jumpToLatest}
          style={{ bottom: bottomInset + 12 }}
          className="absolute left-1/2 -translate-x-1/2"
        >
          <ArrowDownIcon />
          <Trans>Jump to latest</Trans>
        </Button>
      )}
    </div>
  );
}

type TimelineEntry =
  | { type: "card"; thread: ThreadSummaryDto }
  | { type: "group"; messages: MessageDto[]; newDay: boolean };

function timelineEntries(
  items: TimelineItem[],
  timeZone: string,
): TimelineEntry[] {
  const entries: TimelineEntry[] = [];
  let previous: MessageDto | undefined;
  for (const item of items) {
    if (item.type === "card") {
      entries.push(item);
      continue;
    }
    for (const group of messageGroups(item.messages, timeZone)) {
      const first = group[0];
      if (first === undefined) continue;
      entries.push({
        type: "group",
        messages: group,
        newDay:
          previous === undefined ||
          dayKey(previous.createdAt, timeZone) !==
            dayKey(first.createdAt, timeZone),
      });
      previous = group.at(-1);
    }
  }
  return entries;
}
