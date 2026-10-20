import { notifyManager, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { v4 } from "uuid";

import { client } from "@/lib/orpc";

import { insertMessage, type ThreadData } from "./threadData";

export type PendingMessage = {
  clientKey: string;
  text: string;
  state: "sending" | "failed";
};

export function usePendingMessages(queryKey: readonly unknown[]) {
  const queryClient = useQueryClient();
  const [pending, setPending] = useState<PendingMessage[]>([]);

  function update(clientKey: string, state: PendingMessage["state"] | null) {
    setPending((current) =>
      state === null
        ? current.filter((entry) => entry.clientKey !== clientKey)
        : current.map((entry) =>
            entry.clientKey === clientKey ? { ...entry, state } : entry,
          ),
    );
  }

  async function submit(clientKey: string, text: string) {
    try {
      const message = await client.chat.send({ text, clientKey });
      queryClient.setQueryData<ThreadData>(queryKey, (data) =>
        insertMessage(data, message),
      );
      notifyManager.schedule(() => {
        update(clientKey, null);
      });
    } catch {
      update(clientKey, "failed");
    }
  }

  function send(text: string) {
    const clientKey = v4();
    setPending((current) => [
      ...current,
      { clientKey, text, state: "sending" },
    ]);
    void submit(clientKey, text);
  }

  function retry(entry: PendingMessage) {
    update(entry.clientKey, "sending");
    void submit(entry.clientKey, entry.text);
  }

  function discard(entry: PendingMessage) {
    update(entry.clientKey, null);
  }

  return { pending, send, retry, discard };
}
