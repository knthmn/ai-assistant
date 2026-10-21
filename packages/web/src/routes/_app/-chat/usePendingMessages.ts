import { notifyManager, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { v4 } from "uuid";

import { client } from "@/lib/orpc";

import { insertMessage, type ThreadData } from "./threadData";

export type PendingMessage = {
  clientKey: string;
  text: string;
  files: File[];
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

  async function submit(entry: Omit<PendingMessage, "state">) {
    const { clientKey, text, files } = entry;
    try {
      const message = await client.chat.send({ text, clientKey, files });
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

  function send(text: string, files: File[] = []) {
    const entry = { clientKey: v4(), text, files };
    setPending((current) => [...current, { ...entry, state: "sending" }]);
    void submit(entry);
  }

  function retry(entry: PendingMessage) {
    update(entry.clientKey, "sending");
    void submit(entry);
  }

  function discard(entry: PendingMessage) {
    update(entry.clientKey, null);
  }

  return { pending, send, retry, discard };
}
