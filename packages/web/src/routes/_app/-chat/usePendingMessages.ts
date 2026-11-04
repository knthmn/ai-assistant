import {
  notifyManager,
  type QueryClient,
  useQueryClient,
} from "@tanstack/react-query";
import { v4 } from "uuid";

import type { MessageDto, MessageQuoteDto } from "@/definitions/message.defn";
import { type ThreadTarget, threadRefOf } from "@/definitions/thread.defn";
import { client } from "@/lib/orpc";

import { pendingMessages, usePendingList } from "./chatSession";
import { messagesOptions } from "./chatView";
import { insertMessage, type ThreadData } from "./threadData";

export type PendingMessage = {
  clientKey: string;
  thread: ThreadTarget;
  text: string;
  files: File[];
  replyTo: MessageQuoteDto | null;
  state: "sending" | "failed";
};

function update(
  chatKey: string,
  clientKey: string,
  state: PendingMessage["state"] | null,
) {
  pendingMessages.update(chatKey, (current) =>
    state === null
      ? current.filter((entry) => entry.clientKey !== clientKey)
      : current.map((entry) =>
          entry.clientKey === clientKey ? { ...entry, state } : entry,
        ),
  );
}

type SendTarget = {
  chatKey: string;
  queryClient: QueryClient;
  onSent: ((message: MessageDto) => void) | undefined;
};

async function submit(
  target: SendTarget,
  entry: Omit<PendingMessage, "state">,
) {
  const { chatKey, queryClient, onSent } = target;
  const { clientKey, text, files, thread, replyTo } = entry;
  try {
    const message = await client.chat.send({
      text,
      clientKey,
      files,
      thread,
      ...(replyTo === null ? {} : { replyTo: replyTo.id }),
    });
    queryClient.setQueryData<ThreadData>(
      messagesOptions(threadRefOf(message.threadId)).queryKey,
      (data) => insertMessage(data, message),
    );
    notifyManager.schedule(() => {
      update(chatKey, clientKey, null);
      onSent?.(message);
    });
  } catch {
    update(chatKey, clientKey, "failed");
  }
}

export function usePendingMessages(
  chatKey: string,
  thread: ThreadTarget,
  onSent?: (message: MessageDto) => void,
) {
  const queryClient = useQueryClient();
  const pending = usePendingList(chatKey);
  const target: SendTarget = { chatKey, queryClient, onSent };

  function send(
    text: string,
    files: File[] = [],
    replyTo: MessageQuoteDto | null = null,
  ) {
    const entry = { clientKey: v4(), thread, text, files, replyTo };
    pendingMessages.update(chatKey, (current) => [
      ...current,
      { ...entry, state: "sending" },
    ]);
    void submit(target, entry);
  }

  function retry(entry: PendingMessage) {
    update(chatKey, entry.clientKey, "sending");
    void submit(target, entry);
  }

  function discard(entry: PendingMessage) {
    update(chatKey, entry.clientKey, null);
  }

  return { pending, send, retry, discard };
}
