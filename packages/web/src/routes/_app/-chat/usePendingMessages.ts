import { isDefinedError, ORPCError } from "@orpc/client";
import { notifyManager, useQueryClient } from "@tanstack/react-query";
import { v4 } from "uuid";

import { attachmentUrl } from "@/definitions/attachment.defn";
import type { MessageDto, MessageQuoteDto } from "@/definitions/message.defn";
import { type ThreadTarget, threadRefOf } from "@/definitions/thread.defn";
import { client } from "@/lib/orpc";
import { safeFileName } from "@/lib/safeFileName";

import {
  draftEdit,
  MAIN_CHAT,
  markThreadUnavailable,
  NEW_CHAT,
  pendingMessages,
  recoverDraft,
  usePendingList,
} from "./chatSession";
import { messagesOptions } from "./chatView";
import { deliveryConflict, placeMessages, type ThreadData } from "./threadData";

export type PendingMessage = {
  clientKey: string;
  thread: ThreadTarget;
  text: string;
  files: File[];
  replyTo: MessageQuoteDto | null;
  state: "sending" | "failed" | "checking" | "discarded";
  reason?: "offline" | "reply" | "thread" | "size" | "unknown";
  checkFailed?: boolean;
  edited?: boolean;
  filesChanged?: boolean;
};

function sendFailure(error: unknown) {
  if (error instanceof ORPCError && isDefinedError(error)) {
    switch (error.code) {
      case "THREAD_NOT_FOUND":
        return "thread";
      case "MESSAGE_NOT_FOUND":
        return "reply";
      case "FILE_TOO_LARGE":
        return "size";
    }
  }
  return navigator.onLine ? "unknown" : "offline";
}

async function sameFiles(files: File[], stored: MessageDto["files"]) {
  for (const [index, file] of files.entries()) {
    const attachment = stored[index];
    if (
      attachment === undefined ||
      attachment.size !== file.size ||
      attachment.name !== safeFileName(file.name)
    )
      return false;
    const response = await fetch(attachmentUrl(attachment.id), {
      credentials: "same-origin",
    });
    if (!response.ok || response.body === null)
      throw new Error("Could not check the attachment");
    const reader = response.body.getReader();
    let offset = 0;
    try {
      while (true) {
        const chunk = await reader.read();
        if (chunk.done) break;
        const end = offset + chunk.value.length;
        const bytes = new Uint8Array(
          await file.slice(offset, end).arrayBuffer(),
        );
        if (chunk.value.some((byte, i) => bytes[i] !== byte)) return false;
        offset = end;
      }
    } finally {
      await reader.cancel();
    }
    if (offset !== file.size) throw new Error("Incomplete attachment");
  }
  return true;
}

export function usePendingMessages(
  chatKey: string,
  thread: ThreadTarget,
  onSent?: (message: MessageDto) => void,
) {
  const queryClient = useQueryClient();
  const pending = usePendingList(chatKey);

  function current(entry: PendingMessage) {
    return pendingMessages.get(chatKey).includes(entry);
  }

  function replace(entry: PendingMessage, next?: PendingMessage) {
    pendingMessages.update(chatKey, (entries) =>
      entries.flatMap((item) => (item !== entry ? item : (next ?? []))),
    );
  }

  async function delivered(
    entry: PendingMessage,
    message: MessageDto,
    filesReplayed = false,
  ) {
    if (!current(entry)) return;
    let correction = deliveryConflict(entry, message, false);
    if (!correction && entry.filesChanged === true && filesReplayed) {
      try {
        correction = !(await sameFiles(entry.files, message.files));
      } catch {
        replace(entry, { ...entry, state: "failed", checkFailed: true });
        return;
      }
      if (!current(entry)) return;
    }
    queryClient.setQueryData<ThreadData>(
      messagesOptions(threadRefOf(message.threadId)).queryKey,
      (data) => placeMessages(data, [message]),
    );
    notifyManager.schedule(() => {
      if (!current(entry)) return;
      if (correction) {
        const key =
          chatKey === NEW_CHAT && message.threadId !== null
            ? message.threadId
            : chatKey;
        recoverDraft(key, entry, true);
      }
      replace(entry);
      onSent?.(message);
    });
    if (!correction) return "sent" as const;
  }

  async function submit(entry: PendingMessage) {
    const { clientKey, text, files, replyTo } = entry;
    pendingMessages.update(chatKey, (entries) => [
      ...entries.filter(
        (item) => item.state !== "discarded" && item.clientKey !== clientKey,
      ),
      entry,
    ]);
    try {
      const message = await client.chat.send({
        text,
        clientKey,
        files,
        thread: entry.thread,
        ...(replyTo === null ? {} : { replyTo: replyTo.id }),
      });
      await delivered(entry, message, message.filesReplayed);
    } catch (error) {
      if (!current(entry)) return;
      const reason = sendFailure(error);
      if (
        reason === "thread" &&
        typeof entry.thread === "string" &&
        entry.thread !== MAIN_CHAT
      )
        markThreadUnavailable(chatKey);
      replace(entry, { ...entry, state: "failed", reason });
    }
  }

  function send(
    text: string,
    files: File[] = [],
    replyTo: MessageQuoteDto | null = null,
  ) {
    const edit = draftEdit(chatKey);
    const clientKey = edit?.clientKey ?? v4();
    void submit({
      clientKey,
      thread,
      text,
      files,
      replyTo,
      state: "sending",
      edited: edit !== undefined,
      filesChanged:
        edit !== undefined &&
        files.some((file, index) => file !== edit.originalFiles[index]),
    });
  }

  function retry(entry: PendingMessage) {
    if (current(entry) && entry.state === "failed") {
      void submit({
        ...entry,
        state: "sending",
        checkFailed: false,
      });
    }
  }

  function discard(entry: PendingMessage) {
    if (entry.state === "failed" || entry.state === "discarded") {
      replace(entry, {
        ...entry,
        state: entry.state === "failed" ? "discarded" : "failed",
      });
    }
  }

  async function edit(entry: PendingMessage, toMain: boolean) {
    if (!current(entry) || entry.state !== "failed") return;
    const checking: PendingMessage = { ...entry, state: "checking" };
    replace(entry, checking);
    let message: MessageDto | null;
    try {
      message = await client.chat.delivery({ clientKey: entry.clientKey });
    } catch {
      replace(checking, { ...entry, checkFailed: true });
      return;
    }
    if (!current(checking)) return;
    if (message !== null) {
      return delivered(checking, message, true);
    }
    recoverDraft(toMain ? MAIN_CHAT : chatKey, entry, false);
    replace(checking);
    return "edited";
  }

  return { pending, send, retry, discard, edit };
}
