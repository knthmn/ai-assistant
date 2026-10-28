import type { MessageDto } from "@/definitions/message.defn";
import {
  MAIN_THREAD,
  type ThreadRef,
  type ThreadSummaryDto,
} from "@/definitions/thread.defn";
import { orpc } from "@/lib/orpc";

import { MAIN_CHAT, NEW_CHAT } from "./chatSession";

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
  refetchOnWindowFocus: false,
});

export type TimelineItem =
  | { type: "messages"; messages: MessageDto[] }
  | { type: "card"; thread: ThreadSummaryDto };

export function timelineItems(input: {
  messages: readonly MessageDto[];
  threads: readonly ThreadSummaryDto[];
  hasOlder: boolean;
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
  const items: TimelineItem[] = [];
  let run: MessageDto[] = [];
  let cardIndex = 0;
  function flush() {
    if (run.length > 0) items.push({ type: "messages", messages: run });
    run = [];
  }
  for (const message of input.messages) {
    while (
      cardIndex < cards.length &&
      (cards[cardIndex]?.key ?? "") < message.id
    ) {
      flush();
      const card = cards[cardIndex];
      if (card !== undefined) items.push({ type: "card", thread: card.thread });
      cardIndex++;
    }
    run.push(message);
  }
  flush();
  for (const card of cards.slice(cardIndex)) {
    items.push({ type: "card", thread: card.thread });
  }
  return items;
}

export function newestId(ids: readonly (string | null | undefined)[]) {
  let newest: string | undefined;
  for (const id of ids) {
    if (id != null && (newest === undefined || id > newest)) newest = id;
  }
  return newest;
}

export function marksMainUnread(
  message: Pick<MessageDto, "author" | "threadId">,
  screen: { panelOpen: boolean; wide: boolean },
): boolean {
  return (
    screen.panelOpen &&
    !screen.wide &&
    message.threadId === null &&
    message.author === "assistant"
  );
}
