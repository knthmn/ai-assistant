import type { I18n } from "@lingui/core";
import { msg } from "@lingui/core/macro";

import type { MessageDto } from "@/definitions/message.defn";
import {
  MAIN_THREAD,
  type ThreadRef,
  type ThreadSummaryDto,
} from "@/definitions/thread.defn";
import { orpc } from "@/lib/orpc";

import { MAIN_CHAT, NEW_CHAT } from "./chatSession";
import { dayKey } from "./threadData";

export const NEW_THREAD = "new";

export type ChatView =
  | { kind: "main" }
  | { kind: "thread"; id: string }
  | { kind: "new" };

export function viewKey(view: ChatView): string {
  if (view.kind === "main") return MAIN_CHAT;
  return view.kind === "thread" ? view.id : NEW_CHAT;
}

export function viewRef(view: ChatView): ThreadRef | undefined {
  if (view.kind === "main") return MAIN_THREAD;
  return view.kind === "thread" ? view.id : undefined;
}

export function threadLocation(ref: ThreadRef, message?: string) {
  const search = message === undefined ? {} : { message };
  return ref === MAIN_THREAD
    ? ({ to: "/", search } as const)
    : ({
        to: "/threads/$threadId",
        params: { threadId: ref },
        search,
      } as const);
}

export function suggestionsOptions() {
  return orpc.chat.suggestions.queryOptions({
    staleTime: Number.POSITIVE_INFINITY,
    gcTime: Number.POSITIVE_INFINITY,
    refetchOnWindowFocus: false,
  });
}

export function messagesOptions(thread: ThreadRef) {
  return orpc.chat.list.infiniteOptions({
    input: (before: string | undefined) => ({ thread, before }),
    initialPageParam: undefined,
    getNextPageParam: (page) =>
      page.hasMore ? page.messages.at(-1)?.id : undefined,
    staleTime: Number.POSITIVE_INFINITY,
    gcTime: Number.POSITIVE_INFINITY,
    refetchOnWindowFocus: false,
  });
}

export const threadsOptions = orpc.chat.threads.queryOptions({
  input: {},
  staleTime: Number.POSITIVE_INFINITY,
  gcTime: Number.POSITIVE_INFINITY,
  refetchOnWindowFocus: false,
});

export type TimelineItem =
  | { type: "day"; day: string; date: Date }
  | { type: "unread" }
  | { type: "messages"; messages: MessageDto[] }
  | { type: "card"; thread: ThreadSummaryDto };

function firstUnreadId(input: {
  messages: readonly MessageDto[];
  hasOlder: boolean;
  unreadAfter?: string | null | undefined;
}): string | undefined {
  const { messages, unreadAfter } = input;
  if (unreadAfter === undefined) return undefined;
  const oldest = messages[0]?.id;
  if (
    input.hasOlder &&
    (unreadAfter === null || oldest === undefined || oldest > unreadAfter)
  ) {
    return undefined;
  }
  return messages.find(
    (message) =>
      message.author === "assistant" &&
      (unreadAfter === null || message.id > unreadAfter),
  )?.id;
}

export function timelineItems(input: {
  messages: readonly MessageDto[];
  threads: readonly ThreadSummaryDto[];
  hasOlder: boolean;
  timeZone: string;
  unreadAfter?: string | null | undefined;
}): TimelineItem[] {
  const oldest = input.messages[0]?.id;
  const cards = input.threads
    .flatMap((thread) =>
      thread.firstMessageId === null
        ? []
        : [{ key: thread.firstMessageId, thread }],
    )
    .filter(
      ({ key }) => !input.hasOlder || (oldest !== undefined && key > oldest),
    )
    .sort((a, b) => (a.key < b.key ? -1 : 1));
  const unreadId = firstUnreadId(input);
  const items: TimelineItem[] = [];
  let run: MessageDto[] = [];
  let cardIndex = 0;
  let day: string | undefined;
  function flush() {
    if (run.length > 0) items.push({ type: "messages", messages: run });
    run = [];
  }
  for (const message of input.messages) {
    const messageDay = dayKey(message.createdAt, input.timeZone);
    if (messageDay !== day) {
      flush();
      items.push({ type: "day", day: messageDay, date: message.createdAt });
      day = messageDay;
    }
    while (
      cardIndex < cards.length &&
      (cards[cardIndex]?.key ?? "") < message.id
    ) {
      flush();
      const card = cards[cardIndex];
      if (card !== undefined) items.push({ type: "card", thread: card.thread });
      cardIndex++;
    }
    if (message.id === unreadId) {
      flush();
      items.push({ type: "unread" });
    }
    run.push(message);
  }
  flush();
  for (const card of cards.slice(cardIndex)) {
    items.push({ type: "card", thread: card.thread });
  }
  return items;
}

const DAY_MS = 86_400_000;

function dayNumber(date: Date, timeZone: string): number {
  const [year = 0, month = 1, day = 1] = dayKey(date, timeZone)
    .split("-")
    .map(Number);
  return Date.UTC(year, month - 1, day) / DAY_MS;
}

export function dayLabel(
  i18n: I18n,
  date: Date,
  now: Date,
  timeZone: string,
): string {
  const days = dayNumber(now, timeZone) - dayNumber(date, timeZone);
  if (days === 0) return i18n._(msg`Today`);
  if (days === 1) return i18n._(msg`Yesterday`);
  if (days > 1 && days < 7) {
    return new Intl.DateTimeFormat(i18n.locale, {
      weekday: "long",
      timeZone,
    }).format(date);
  }
  const sameYear =
    dayKey(date, timeZone).slice(0, 4) === dayKey(now, timeZone).slice(0, 4);
  return new Intl.DateTimeFormat(
    i18n.locale,
    sameYear
      ? { month: "long", day: "numeric", timeZone }
      : { dateStyle: "long", timeZone },
  ).format(date);
}

export function newestId(ids: readonly (string | null | undefined)[]) {
  let newest: string | undefined;
  for (const id of ids) {
    if (id != null && (newest === undefined || id > newest)) newest = id;
  }
  return newest;
}
