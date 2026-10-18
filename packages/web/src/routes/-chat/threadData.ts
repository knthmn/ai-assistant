import type { InfiniteData } from "@tanstack/react-query";

import type { MessageDto, MessagePageDto } from "@/definitions/message.defn";

import type { PendingMessage } from "./usePendingMessages";

export type ThreadData = InfiniteData<MessagePageDto, string | undefined>;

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

export function threadMessages(data: ThreadData | undefined): MessageDto[] {
  return (data?.pages ?? []).flatMap((page) => page.messages).reverse();
}

export function dayKey(date: Date, timeZone: string): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(date);
}

export function visiblePending(
  messages: MessageDto[],
  pending: PendingMessage[],
): PendingMessage[] {
  const storedKeys = new Set(messages.map((message) => message.clientKey));
  return pending.filter((entry) => !storedKeys.has(entry.clientKey));
}
