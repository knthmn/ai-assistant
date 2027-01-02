import { plural } from "@lingui/core/macro";
import { useLingui } from "@lingui/react";
import { Trans, useLingui as useLinguiMacro } from "@lingui/react/macro";
import { cn } from "cn";
import { ArrowDownIcon } from "lucide-react";
import {
  type RefObject,
  useCallback,
  useEffect,
  useEffectEvent,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { type MessageDto, quoteExcerpt } from "@/definitions/message.defn";
import type { ThreadSummaryDto } from "@/definitions/thread.defn";

import { ChatLiveStatus } from "./AgentLiveStatus";
import { type ScrollPosition, scrollPositions } from "./chatSession";
import { dayLabel, type TimelineItem, timelineItems } from "./chatView";
import { MessageActionsProvider } from "./MessageActions";
import { MessageBubble, PendingBubble } from "./MessageBubble";
import { focusMessageRow } from "./messageFocus";
import { readScrollPosition, restoreScrollPosition } from "./scrollAnchor";
import { ThreadCard } from "./ThreadCard";
import { dayKey, messageGroups } from "./threadData";
import type { PendingMessage } from "./usePendingMessages";

const NEAR_BOTTOM_PX = 80;
const BOTTOM_FADE_PX = 12;
const HIGHLIGHT_MS = 2500;
const UNREAD_DIVIDER_MARGIN_PX = 64;
const MATCH_VISIBLE_PX = 40;

function scrollToDistanceFromBottom(scroller: HTMLElement, distance: number) {
  scroller.scrollTop = scroller.scrollHeight - scroller.clientHeight - distance;
}

function messageRow(
  scroller: HTMLElement,
  messageId: string,
): HTMLElement | null {
  return scroller.querySelector<HTMLElement>(
    `[data-message-id="${CSS.escape(messageId)}"]`,
  );
}

type MatchPosition = { messageId: string; offset: number };

type ScrollState = {
  oldest: string | undefined;
  newest: string | undefined;
  lastPending: string | undefined;
  replyFailed: boolean;
  distanceFromBottom: number;
};

export function MessageList({
  messages,
  pending,
  replyFailed,
  hasOlder,
  olderFailed,
  loadingOlder,
  onLoadOlder,
  onRetry,
  onEdit,
  missing = false,
  onDiscard,
  onJumpToLatest,
  focusMessageId,
  focusMode = "focus",
  onMessageFocused,
  search,
  submissions = 0,
  bottomInset = 0,
  scrollKey,
  cards = [],
  emptyText,
  onMove,
  onReply,
  onSelect,
  onInfo,
  selection,
  listRef,
  onLatestSeen,
  unreadAfter,
  label,
  threadId = null,
}: {
  threadId?: string | null;
  label?: string | undefined;
  onSelect?: ((message: MessageDto) => void) | undefined;
  onInfo?: ((message: MessageDto) => void) | undefined;
  selection?:
    | {
        selected: ReadonlySet<string>;
        onToggle: (messageId: string) => void;
      }
    | undefined;
  listRef?: RefObject<HTMLElement | null> | undefined;
  messages: MessageDto[];
  pending: PendingMessage[];
  replyFailed: boolean;
  hasOlder: boolean;
  olderFailed: boolean;
  loadingOlder: boolean;
  onLoadOlder: () => void;
  onRetry: (message: PendingMessage) => void;
  onEdit: (message: PendingMessage) => void;
  missing?: boolean;
  onDiscard: (message: PendingMessage) => void;
  onJumpToLatest: () => void;
  focusMessageId?: string | undefined;
  focusMode?: "focus" | "scroll";
  onMessageFocused?: () => void;
  search?:
    | { pattern: RegExp | undefined; currentId: string | undefined }
    | undefined;
  submissions?: number;
  bottomInset?: number;
  scrollKey: string;
  cards?: readonly ThreadSummaryDto[];
  emptyText?: string | undefined;
  onMove?: ((message: MessageDto) => void) | undefined;
  onReply?: ((message: MessageDto) => void) | undefined;
  onLatestSeen?: ((messageId: string) => void) | undefined;
  unreadAfter?: string | null | undefined;
}) {
  const { i18n } = useLingui();
  const { t } = useLinguiMacro();
  const scrollRef = useRef<HTMLElement>(null);
  const setScroller = useCallback(
    (node: HTMLElement | null) => {
      scrollRef.current = node;
      if (listRef !== undefined) listRef.current = node;
    },
    [listRef],
  );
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

  const selecting = selection !== undefined;
  const focusSelected = useEffectEvent(() => {
    const [first] = selection?.selected ?? [];
    if (first === undefined) return;
    scrollRef.current
      ?.querySelector<HTMLElement>(
        `[data-select-checkbox="${CSS.escape(first)}"]`,
      )
      ?.focus({ preventScroll: true });
  });
  useEffect(() => {
    if (selecting) focusSelected();
  }, [selecting]);

  const scrollRestorationId = useId();
  const pinnedAnchor = useRef<ScrollPosition | undefined>(undefined);
  const pinnedTop = useRef(0);
  const previous = useRef<ScrollState | undefined>(undefined);
  const [showJump, setShowJump] = useState(false);
  const readingPosition = useRef<ScrollPosition | undefined>(undefined);
  const seenSubmissions = useRef(submissions);
  const lastMatch = useRef<MatchPosition | undefined>(undefined);
  const [matchBehind, setMatchBehind] = useState<MatchPosition>();
  const jumpingToBottom = useRef(false);
  const [awayFrom, setAwayFrom] = useState<string>();
  const [highlightedId, setHighlightedId] = useState<string>();
  const [announcement, setAnnouncement] = useState({ key: 0, text: "" });
  function announce(text: string) {
    setAnnouncement((current) => ({ key: current.key + 1, text }));
  }
  const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const [now, setNow] = useState(() => new Date());
  const sections = useMemo(
    () =>
      timelineSections(
        timelineItems({
          messages,
          threads: cards,
          hasOlder,
          timeZone,
          unreadAfter,
        }),
        timeZone,
      ),
    [messages, cards, hasOlder, timeZone, unreadAfter],
  );
  const pattern = search?.pattern;
  const highlights = useMemo(
    () =>
      pattern === undefined
        ? undefined
        : {
            current: { pattern, current: true },
            other: { pattern, current: false },
          },
    [pattern],
  );
  const oldest = messages[0]?.id;
  const newestMessage = messages.at(-1);
  const newest = newestMessage?.id;
  const awaitingReply =
    !replyFailed &&
    (newestMessage?.author === "user" ||
      pending.some((message) => message.state === "sending"));
  const lastPending = pending.at(-1)?.clientKey;
  const arrived = awayFrom === undefined ? 0 : countAfter(messages, awayFrom);

  useLayoutEffect(() => {
    const scroller = scrollRef.current;
    if (scroller === null) return;
    const before = previous.current;
    if (before === undefined) {
      const saved = scrollPositions.get(scrollKey);
      if (restoreScrollPosition(scroller, saved)) {
        pinnedAnchor.current = saved;
        pinnedTop.current = scroller.scrollTop;
      } else {
        scroller.scrollTop = scroller.scrollHeight;
      }
    } else if (
      lastPending !== undefined &&
      before.lastPending !== lastPending
    ) {
      pinnedAnchor.current = undefined;
      scroller.scrollTop = scroller.scrollHeight;
      nearBottom.current = true;
    } else if (
      pinnedAnchor.current !== undefined &&
      restoreScrollPosition(scroller, pinnedAnchor.current)
    ) {
      pinnedTop.current = scroller.scrollTop;
    } else if (before.oldest !== oldest && before.newest === newest) {
      pinnedAnchor.current = undefined;
      scrollToDistanceFromBottom(scroller, before.distanceFromBottom);
    } else if (nearBottom.current) {
      pinnedAnchor.current = undefined;
      scroller.scrollTop = scroller.scrollHeight;
      nearBottom.current = true;
    }
    syncScrollState(scroller);
    syncAway(before?.newest ?? newest);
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
      replyFailed,
      distanceFromBottom:
        scroller.scrollHeight - scroller.clientHeight - scroller.scrollTop,
    };
  }, [
    oldest,
    newest,
    newestMessage,
    lastPending,
    replyFailed,
    t,
    scrollKey,
    onLatestSeen,
  ]);

  function syncScrollState(scroller: HTMLElement) {
    if (scroller.clientHeight === 0) return;
    const distance =
      scroller.scrollHeight - scroller.clientHeight - scroller.scrollTop;
    nearBottom.current = distance < NEAR_BOTTOM_PX;
    updateJump(scroller);
    if (previous.current !== undefined) {
      previous.current = { ...previous.current, distanceFromBottom: distance };
    }
  }

  function updateJump(scroller: HTMLElement) {
    const distance =
      scroller.scrollHeight - scroller.clientHeight - scroller.scrollTop;
    if (distance < NEAR_BOTTOM_PX) jumpingToBottom.current = false;
    setShowJump(!jumpingToBottom.current && distance > scroller.clientHeight);
  }

  function syncAway(newestSeen: string | undefined) {
    setAwayFrom((current) =>
      nearBottom.current ? undefined : (current ?? newestSeen),
    );
  }

  useLayoutEffect(() => {
    const scroller = scrollRef.current;
    if (scroller === null || !nearBottom.current) return;
    scroller.scrollTop = scroller.scrollHeight;
  }, [bottomInset]);

  const searching = search !== undefined;
  const rememberReading = useEffectEvent(() => {
    const scroller = scrollRef.current;
    lastMatch.current = undefined;
    readingPosition.current =
      scroller === null
        ? undefined
        : readScrollPosition(scroller, nearBottom.current);
  });
  const returnToReading = useEffectEvent(() => {
    const position = readingPosition.current;
    const match = lastMatch.current;
    readingPosition.current = undefined;
    const scroller = scrollRef.current;
    if (scroller === null || position === undefined) return;
    if (position.atBottom) {
      pinnedAnchor.current = undefined;
      scroller.scrollTop = scroller.scrollHeight;
    } else {
      const anchorId = messages.find(
        (message) => message.id >= position.anchorId,
      )?.id;
      if (anchorId !== undefined) {
        const anchor = { ...position, anchorId };
        restoreScrollPosition(scroller, anchor);
        pinnedAnchor.current = anchor;
        pinnedTop.current = scroller.scrollTop;
      }
    }
    syncScrollState(scroller);
    syncAway(newest);
    setMatchBehind(
      match !== undefined && !matchInView(scroller, match) ? match : undefined,
    );
  });
  useLayoutEffect(() => {
    if (searching) rememberReading();
    else returnToReading();
  }, [searching]);
  useLayoutEffect(() => {
    if (submissions === seenSubmissions.current) return;
    seenSubmissions.current = submissions;
    if (readingPosition.current !== undefined) {
      readingPosition.current = { atBottom: true };
    }
  }, [submissions]);

  useLayoutEffect(() => {
    const scroller = scrollRef.current;
    if (scroller === null || focusMessageId === undefined) return;
    const target = messageRow(scroller, focusMessageId);
    if (target === null) return;
    pinnedAnchor.current = undefined;
    if (focusMode === "scroll") {
      const hit = target.querySelector("[data-search-match]") ?? target;
      const rect = hit.getBoundingClientRect();
      lastMatch.current = {
        messageId: focusMessageId,
        offset: rect.top + rect.height / 2 - target.getBoundingClientRect().top,
      };
      hit.scrollIntoView({ block: "center" });
    } else {
      target.scrollIntoView({ block: "center" });
      focusMessageRow(target);
    }
    syncScrollState(scroller);
    syncAway(messages.at(-1)?.id);
    setHighlightedId(focusMode === "focus" ? focusMessageId : undefined);
    onMessageFocused?.();
  }, [focusMessageId, focusMode, messages, onMessageFocused]);

  function matchInView(scroller: HTMLElement, match: MatchPosition): boolean {
    const row = messageRow(scroller, match.messageId)?.getBoundingClientRect();
    if (row === undefined) return false;
    const view = scroller.getBoundingClientRect();
    return (
      row.top + match.offset >= view.top + MATCH_VISIBLE_PX &&
      row.top + match.offset <= view.bottom - bottomInset - MATCH_VISIBLE_PX
    );
  }

  function backToMatch(match: MatchPosition) {
    const scroller = scrollRef.current;
    const row =
      scroller === null ? null : messageRow(scroller, match.messageId);
    setMatchBehind(undefined);
    if (scroller === null || row === null) return;
    pinnedAnchor.current = undefined;
    jumpingToBottom.current = false;
    focusMessageRow(row);
    scroller.scrollTop +=
      row.getBoundingClientRect().top +
      match.offset -
      scroller.getBoundingClientRect().top -
      (scroller.clientHeight - bottomInset) / 2;
    syncScrollState(scroller);
    syncAway(newest);
  }

  useEffect(() => {
    const midnight = new Date(now);
    midnight.setHours(24, 0, 0, 0);
    const timer = setTimeout(() => {
      setNow(new Date());
    }, midnight.getTime() - now.getTime());
    return () => {
      clearTimeout(timer);
    };
  }, [now]);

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
    if (scroller.clientHeight === 0) return;
    scrollPositions.set(
      scrollKey,
      readScrollPosition(scroller, nearBottom.current),
    );
  }

  function handleScroll() {
    const scroller = scrollRef.current;
    if (scroller === null || previous.current === undefined) return;
    syncScrollState(scroller);
    syncAway(newest);
    if (matchBehind !== undefined && matchInView(scroller, matchBehind)) {
      setMatchBehind(undefined);
    }
    if (nearBottom.current && newest !== undefined) onLatestSeen?.(newest);
    if (Math.abs(scroller.scrollTop - pinnedTop.current) > 1) {
      pinnedAnchor.current = undefined;
    }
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
      } else if (nearBottom.current || jumpingToBottom.current) {
        scroller.scrollTop = scroller.scrollHeight;
      }
      syncScrollState(scroller);
    });
    observer.observe(content);
    const release = () => {
      pinnedAnchor.current = undefined;
      jumpingToBottom.current = false;
    };
    const inputs = [
      "wheel",
      "touchstart",
      "pointerdown",
      "keydown",
      "focusin",
    ] as const;
    const scrollEnded = () => {
      if (!jumpingToBottom.current) return;
      jumpingToBottom.current = false;
      syncScrollState(scroller);
    };
    for (const type of inputs) {
      scroller.addEventListener(type, release, { passive: true });
    }
    scroller.addEventListener("scrollend", scrollEnded);
    return () => {
      observer.disconnect();
      for (const type of inputs) scroller.removeEventListener(type, release);
      scroller.removeEventListener("scrollend", scrollEnded);
    };
  }, []);

  function jumpToLatest() {
    const scroller = scrollRef.current;
    if (scroller === null) return;
    pinnedAnchor.current = undefined;
    const behavior = window.matchMedia("(prefers-reduced-motion: reduce)")
      .matches
      ? "auto"
      : "smooth";
    const view = scroller.getBoundingClientRect();
    const dividerTop = scroller
      .querySelector("[data-unread-divider]")
      ?.getBoundingClientRect().top;
    if (dividerTop !== undefined && dividerTop > view.bottom - bottomInset) {
      scroller.scrollTo({
        top:
          scroller.scrollTop + dividerTop - view.top - UNREAD_DIVIDER_MARGIN_PX,
        behavior,
      });
      return;
    }
    jumpingToBottom.current = true;
    scroller.scrollTo({ top: scroller.scrollHeight, behavior });
    setShowJump(false);
    onJumpToLatest();
  }

  return (
    <MessageActionsProvider toolbarStop={toolbarStop} listRef={scrollRef}>
      <div className="relative min-h-0 flex-1">
        <section
          ref={setScroller}
          data-scroll-restoration-id={scrollRestorationId}
          onScroll={handleScroll}
          // eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex
          tabIndex={0}
          aria-label={label ?? t`Messages`}
          style={{
            maskImage: `linear-gradient(to bottom, black calc(100% - ${String(bottomInset + BOTTOM_FADE_PX)}px), transparent calc(100% - ${String(bottomInset)}px)), linear-gradient(black, black)`,
            maskSize: "calc(100% - 1rem) 100%, 1rem 100%",
            maskPosition: "left top, right top",
            maskRepeat: "no-repeat",
          }}
          className="relative h-full scroll-pt-10 overflow-x-hidden overflow-y-auto overscroll-contain focus-ring outline-none focus-visible:ring-inset"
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
            {sections.length === 0 && pending.length === 0 && (
              <p className="py-12 text-center text-muted-foreground">
                {emptyText ?? (
                  <Trans>No messages yet. Send a message to start.</Trans>
                )}
              </p>
            )}
            {sections.map((section) => (
              <div key={section.key} className="flex flex-col">
                {section.date !== undefined && (
                  <DayLine
                    label={dayLabel(i18n, section.date, now, timeZone)}
                  />
                )}
                {section.entries.map((entry, index) => {
                  const spacing =
                    index === 0 && section.date === undefined
                      ? undefined
                      : entry.type === "message" && !entry.groupStart
                        ? "mt-2"
                        : "mt-5";
                  if (entry.type === "card") {
                    return (
                      <ThreadCard
                        key={`card:${entry.thread.id}`}
                        thread={entry.thread}
                        className={spacing}
                      />
                    );
                  }
                  if (entry.type === "unread") {
                    return (
                      <p
                        key="unread"
                        data-unread-divider=""
                        className={cn(
                          "flex items-center gap-3 text-xs font-medium text-primary",
                          spacing,
                        )}
                      >
                        <span
                          aria-hidden
                          className="h-px flex-1 bg-primary/40"
                        />
                        <Trans>New messages</Trans>
                        <span
                          aria-hidden
                          className="h-px flex-1 bg-primary/40"
                        />
                      </p>
                    );
                  }
                  const { message } = entry;
                  const searchHighlight =
                    message.id === search?.currentId
                      ? highlights?.current
                      : highlights?.other;
                  if (selection !== undefined) {
                    return (
                      <SelectableMessage
                        key={message.id}
                        message={message}
                        selected={selection.selected.has(message.id)}
                        onToggle={selection.onToggle}
                        className={spacing}
                      >
                        <MessageBubble
                          message={message}
                          showRead={
                            message.author === "user" && message.readAt !== null
                          }
                          highlighted={message.id === highlightedId}
                          searchHighlight={searchHighlight}
                          timeZone={timeZone}
                        />
                      </SelectableMessage>
                    );
                  }
                  return (
                    <div key={message.id} className={spacing}>
                      <MessageBubble
                        message={message}
                        showRead={
                          message.author === "user" && message.readAt !== null
                        }
                        highlighted={message.id === highlightedId}
                        searchHighlight={searchHighlight}
                        timeZone={timeZone}
                        onToolbarFocus={setToolbarChoice}
                        onMove={onMove}
                        onReply={onReply}
                        onSelect={onSelect}
                        onInfo={onInfo}
                      />
                    </div>
                  );
                })}
              </div>
            ))}
            {pending.length > 0 &&
              sections.at(-1)?.key !== dayKey(now, timeZone) && (
                <DayLine label={dayLabel(i18n, now, now, timeZone)} />
              )}
            {pending.map((message) => (
              <PendingBubble
                key={message.clientKey}
                message={message}
                missing={missing}
                onEdit={() => {
                  onEdit(message);
                }}
                onRetry={() => {
                  onRetry(message);
                }}
                onDiscard={() => {
                  onDiscard(message);
                }}
              />
            ))}
            <ChatLiveStatus
              threadId={threadId}
              awaitingReply={awaitingReply}
              onRetry={() => {
                scrollRef.current?.focus({ preventScroll: true });
              }}
            />
          </div>
          <div
            role="status"
            className="mx-auto max-w-4xl px-4 pb-6 text-sm md:px-6"
          >
            {replyFailed ? (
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
        {!searching && (
          <div
            style={{ bottom: bottomInset + 12 }}
            className="pointer-events-none absolute inset-x-0 flex flex-wrap justify-center gap-2 px-4"
          >
            {matchBehind !== undefined &&
              messages.some(
                (message) => message.id === matchBehind.messageId,
              ) && (
                <Button
                  type="button"
                  variant="floating"
                  className="pointer-events-auto pointer-coarse:h-11"
                  onClick={() => {
                    backToMatch(matchBehind);
                  }}
                >
                  <Trans>Back to match</Trans>
                </Button>
              )}
            {showJump && (
              <Button
                type="button"
                variant="floating"
                onClick={jumpToLatest}
                aria-label={
                  arrived > 0
                    ? t`Jump to latest, ${plural(arrived, {
                        one: "# new message",
                        other: "# new messages",
                      })}`
                    : undefined
                }
                className="pointer-events-auto pointer-coarse:h-11"
              >
                <ArrowDownIcon />
                <Trans>Jump to latest</Trans>
                {arrived > 0 && (
                  <Badge className="tabular-nums">{arrived}</Badge>
                )}
              </Button>
            )}
          </div>
        )}
      </div>
    </MessageActionsProvider>
  );
}

function SelectableMessage({
  message,
  selected,
  onToggle,
  className,
  children,
}: {
  message: MessageDto;
  selected: boolean;
  onToggle: (messageId: string) => void;
  className: string | undefined;
  children: React.ReactNode;
}) {
  const { t } = useLinguiMacro();
  const summary =
    message.text === ""
      ? message.files.map((file) => file.name).join(", ")
      : quoteExcerpt(message.text, 60);
  return (
    <div
      data-selectable-message={message.id}
      className={cn(
        "-mx-2 flex items-start gap-3 rounded-lg px-2 py-1",
        selected && "bg-primary/5",
        className,
      )}
      onClickCapture={(event) => {
        if ((event.target as Element).closest("[data-select-control]")) {
          return;
        }
        event.preventDefault();
        event.stopPropagation();
        onToggle(message.id);
      }}
    >
      <span
        data-select-control=""
        className={cn(
          "relative flex shrink-0",
          message.author === "user" ? "mt-3" : "mt-1.5",
        )}
      >
        <Checkbox
          data-select-checkbox={message.id}
          checked={selected}
          onCheckedChange={() => {
            onToggle(message.id);
          }}
          aria-label={
            message.author === "user"
              ? t`Select your message: ${summary}`
              : t`Select the assistant's message: ${summary}`
          }
        />
      </span>
      <div inert className="min-w-0 flex-1">
        {children}
      </div>
    </div>
  );
}

type TimelineEntry =
  | { type: "card"; thread: ThreadSummaryDto }
  | { type: "unread" }
  | {
      type: "message";
      message: MessageDto;
      groupStart: boolean;
    };

function DayLine({ label }: { label: string }) {
  return (
    <p className="sticky top-0 z-20 -mx-4 flex items-center gap-3 bg-background px-4 py-2 text-xs font-medium whitespace-nowrap text-muted-foreground [overflow-anchor:none]">
      <span aria-hidden className="h-px flex-1 bg-border" />
      {label}
      <span aria-hidden className="h-px flex-1 bg-border" />
    </p>
  );
}

type TimelineSection = {
  key: string;
  date: Date | undefined;
  entries: TimelineEntry[];
};

function timelineSections(
  items: TimelineItem[],
  timeZone: string,
): TimelineSection[] {
  const sections: TimelineSection[] = [];
  let section: TimelineSection | undefined;
  for (const item of items) {
    if (item.type === "day") {
      section = { key: item.day, date: item.date, entries: [] };
      sections.push(section);
      continue;
    }
    if (section === undefined) {
      section = { key: "start", date: undefined, entries: [] };
      sections.push(section);
    }
    if (item.type === "messages") {
      for (const group of messageGroups(item.messages, timeZone)) {
        group.forEach((message, position) => {
          section?.entries.push({
            type: "message",
            message,
            groupStart: position === 0,
          });
        });
      }
    } else {
      section.entries.push(item);
    }
  }
  return sections;
}

function countAfter(messages: readonly MessageDto[], id: string): number {
  let count = 0;
  for (let index = messages.length - 1; index >= 0; index--) {
    if ((messages[index]?.id ?? "") <= id) break;
    count++;
  }
  return count;
}
