import type { InfiniteData } from "@tanstack/react-query";

import type { LinkCardDto } from "@/definitions/linkPreview.defn";
import {
  type MessageDto,
  type MessagePageDto,
  type MessageReadDto,
  quoteExcerpt,
} from "@/definitions/message.defn";
import type { ThreadRef } from "@/definitions/thread.defn";

import type { PendingMessage } from "./usePendingMessages";

export type ThreadData = InfiniteData<MessagePageDto, string | undefined>;

function sameValue(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (a instanceof Date || b instanceof Date) {
    return (
      a instanceof Date && b instanceof Date && a.getTime() === b.getTime()
    );
  }
  if (
    typeof a !== "object" ||
    typeof b !== "object" ||
    a === null ||
    b === null ||
    Array.isArray(a) !== Array.isArray(b)
  ) {
    return false;
  }
  const left = Object.entries(a);
  const right = new Map<string, unknown>(Object.entries(b));
  return (
    left.length === right.size &&
    left.every(
      ([key, value]) => right.has(key) && sameValue(value, right.get(key)),
    )
  );
}

export function keepUnchangedMessages(
  previous: ThreadData | undefined,
  next: ThreadData,
): ThreadData {
  if (previous === undefined) return next;
  const known = new Map(
    previous.pages.flatMap((page) =>
      page.messages.map((message) => [message.id, message] as const),
    ),
  );
  return {
    ...next,
    pages: next.pages.map((page) => ({
      ...page,
      messages: page.messages.map((message) => {
        const old = known.get(message.id);
        return old !== undefined && sameValue(old, message) ? old : message;
      }),
    })),
  };
}

export function insertMessage(
  data: ThreadData | undefined,
  message: MessageDto,
): ThreadData | undefined {
  const [newest, ...older] = data?.pages ?? [];
  if (data === undefined || newest === undefined) return data;
  const known = data.pages.some((page) =>
    page.messages.some((entry) => entry.id === message.id),
  );
  if (known) return data;

  const messages = [...newest.messages, message].sort((a, b) =>
    a.id < b.id ? 1 : -1,
  );
  return { ...data, pages: [{ ...newest, messages }, ...older] };
}

export function removeMessages(
  data: ThreadData | undefined,
  ids: ReadonlySet<string>,
): ThreadData | undefined {
  if (data === undefined) return data;
  const known = data.pages.some((page) =>
    page.messages.some((message) => ids.has(message.id)),
  );
  if (!known) return data;
  return {
    ...data,
    pages: data.pages.map((page) => ({
      ...page,
      messages: page.messages.filter((message) => !ids.has(message.id)),
    })),
  };
}

export function placeMessages(
  data: ThreadData | undefined,
  messages: readonly MessageDto[],
): ThreadData | undefined {
  if (data === undefined) return data;
  const known = new Set(
    data.pages.flatMap((page) => page.messages.map((message) => message.id)),
  );
  const pages = data.pages.map((page) => ({
    ...page,
    messages: [...page.messages],
  }));
  let changed = false;
  for (const message of messages) {
    if (known.has(message.id)) continue;
    const index = pages.findIndex((page, position) => {
      const oldest = page.messages.at(-1)?.id;
      const last = position === pages.length - 1;
      return (
        (oldest !== undefined && message.id > oldest) || (last && !page.hasMore)
      );
    });
    const page = pages[index];
    if (page === undefined) continue;
    page.messages = [...page.messages, message].sort((a, b) =>
      a.id < b.id ? 1 : -1,
    );
    changed = true;
  }
  return changed ? { ...data, pages } : data;
}

export function markRead(
  data: ThreadData | undefined,
  reads: readonly MessageReadDto[],
): ThreadData | undefined {
  if (data === undefined || reads.length === 0) return data;
  const readAt = new Map(reads.map((read) => [read.id, read.readAt]));
  let changed = false;
  const pages = data.pages.map((page) => {
    if (
      !page.messages.some(
        (message) => message.readAt === null && readAt.has(message.id),
      )
    ) {
      return page;
    }
    changed = true;
    return {
      ...page,
      messages: page.messages.map((message) => {
        const at = readAt.get(message.id);
        return message.readAt === null && at !== undefined
          ? { ...message, readAt: at }
          : message;
      }),
    };
  });
  return changed ? { ...data, pages } : data;
}

export function setLinkCard(
  data: ThreadData | undefined,
  messageId: string,
  linkCard: LinkCardDto,
): ThreadData | undefined {
  if (data === undefined) return data;
  let changed = false;
  const pages = data.pages.map((page) => {
    if (!page.messages.some((message) => message.id === messageId)) {
      return page;
    }
    changed = true;
    return {
      ...page,
      messages: page.messages.map((message) =>
        message.id === messageId ? { ...message, linkCard } : message,
      ),
    };
  });
  return changed ? { ...data, pages } : data;
}

export function updateMessage(
  data: ThreadData | undefined,
  updated: MessageDto,
): ThreadData | undefined {
  if (data === undefined) return data;
  const excerpt = quoteExcerpt(updated.text);
  let changed = false;
  const pages = data.pages.map((page) => {
    if (
      !page.messages.some(
        (message) =>
          message.id === updated.id ||
          (message.replyTo?.id === updated.id &&
            message.replyTo.excerpt !== excerpt),
      )
    ) {
      return page;
    }
    changed = true;
    return {
      ...page,
      messages: page.messages.map((message) => {
        if (message.id === updated.id) return updated;
        if (message.replyTo?.id === updated.id) {
          return { ...message, replyTo: { ...message.replyTo, excerpt } };
        }
        return message;
      }),
    };
  });
  return changed ? { ...data, pages } : data;
}

export function knownEdit(
  caches: readonly (readonly [unknown, ThreadData | undefined])[],
  updated: MessageDto,
): boolean {
  const editedAt = updated.editedAt?.getTime();
  return caches.some(([, data]) =>
    data?.pages.some((page) =>
      page.messages.some(
        (message) =>
          message.id === updated.id && message.editedAt?.getTime() === editedAt,
      ),
    ),
  );
}

export function threadMessages(data: ThreadData | undefined): MessageDto[] {
  return (data?.pages ?? []).flatMap((page) => page.messages).reverse();
}

const dayFormats = new Map<string, Intl.DateTimeFormat>();
const minuteFormats = new Map<string, Intl.DateTimeFormat>();

function cachedFormat(
  cache: Map<string, Intl.DateTimeFormat>,
  timeZone: string,
  options: Intl.DateTimeFormatOptions,
): Intl.DateTimeFormat {
  let format = cache.get(timeZone);
  if (format === undefined) {
    format = new Intl.DateTimeFormat("en-CA", { ...options, timeZone });
    cache.set(timeZone, format);
  }
  return format;
}

export function dayKey(date: Date, timeZone: string): string {
  return cachedFormat(dayFormats, timeZone, {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(date);
}

export function minuteKey(date: Date, timeZone: string): string {
  return cachedFormat(minuteFormats, timeZone, {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).format(date);
}

export function messageGroups(
  messages: MessageDto[],
  timeZone: string,
): MessageDto[][] {
  const groups: MessageDto[][] = [];
  let last: { author: string; minute: string } | undefined;
  for (const message of messages) {
    const minute = minuteKey(message.createdAt, timeZone);
    const group = groups.at(-1);
    if (
      group !== undefined &&
      last?.author === message.author &&
      last.minute === minute
    ) {
      group.push(message);
    } else {
      groups.push([message]);
    }
    last = { author: message.author, minute };
  }
  return groups;
}

export function deliveryConflict(
  entry: PendingMessage,
  message: MessageDto,
  filesReplayed: boolean,
) {
  return (
    entry.edited === true &&
    (message.text !== entry.text ||
      message.replyTo?.id !== entry.replyTo?.id ||
      message.files.length !== entry.files.length ||
      (entry.filesChanged === true && filesReplayed))
  );
}

export function visiblePending(
  messages: readonly MessageDto[],
  pending: readonly PendingMessage[],
): PendingMessage[] {
  const stored = new Map(
    messages.map((message) => [message.clientKey, message]),
  );
  return pending.filter((entry) => {
    const message = stored.get(entry.clientKey);
    return (
      message === undefined ||
      (entry.state !== "sending" && deliveryConflict(entry, message, true))
    );
  });
}

export const FOCUS_SEARCH_MAX_MESSAGES = 1000;

export type FocusStep = "show" | "wait" | "loadOlder" | "giveUp";

export function focusStep(input: {
  target: string;
  messages: readonly MessageDto[];
  hasOlder: boolean;
  loadingOlder: boolean;
  olderFailed: boolean;
  waitForNewer: boolean;
}): FocusStep {
  const { target, messages } = input;
  if (messages.some((message) => message.id === target)) return "show";
  const newest = messages.at(-1)?.id;
  if (newest !== undefined && target > newest) {
    return input.waitForNewer ? "wait" : "giveUp";
  }
  if (!input.hasOlder || messages.length >= FOCUS_SEARCH_MAX_MESSAGES) {
    return "giveUp";
  }
  if (input.loadingOlder || input.olderFailed) return "wait";
  return "loadOlder";
}

export type FocusLocation = "wait" | "here" | "navigate" | "notFound";

export function focusLocation(input: {
  failed: boolean;
  found: boolean | undefined;
  focusRef: ThreadRef | undefined;
  currentRef: ThreadRef | undefined;
}): FocusLocation {
  if (input.failed || input.found === false) return "notFound";
  if (input.focusRef === undefined) return "wait";
  if (input.focusRef === input.currentRef) return "here";
  return "navigate";
}
