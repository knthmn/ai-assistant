import {
  notifyManager,
  type QueryClient,
  useQueryClient,
} from "@tanstack/react-query";
import { v4 } from "uuid";

import { client } from "@/lib/orpc";

import { pendingMessages, usePendingList } from "./chatSession";
import { insertMessage, type ThreadData } from "./threadData";

export type PendingMessage = {
  clientKey: string;
  text: string;
  files: File[];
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

async function submit(
  target: {
    chatKey: string;
    queryKey: readonly unknown[];
    queryClient: QueryClient;
  },
  entry: Omit<PendingMessage, "state">,
) {
  const { chatKey, queryKey, queryClient } = target;
  const { clientKey, text, files } = entry;
  try {
    const message = await client.chat.send({ text, clientKey, files });
    queryClient.setQueryData<ThreadData>(queryKey, (data) =>
      insertMessage(data, message),
    );
    notifyManager.schedule(() => {
      update(chatKey, clientKey, null);
    });
  } catch {
    update(chatKey, clientKey, "failed");
  }
}

export function usePendingMessages(
  chatKey: string,
  queryKey: readonly unknown[],
) {
  const queryClient = useQueryClient();
  const pending = usePendingList(chatKey);
  const target = { chatKey, queryKey, queryClient };

  function send(text: string, files: File[] = []) {
    const entry = { clientKey: v4(), text, files };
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
