import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useEffectEvent, useState } from "react";

import {
  CHAT_STREAM_HEARTBEAT_MS,
  type ChatEventDto,
  type MessageDto,
} from "@/definitions/message.defn";
import { threadRefOf } from "@/definitions/thread.defn";
import { client, orpc } from "@/lib/orpc";

import {
  lastStreamEnd,
  setLastStreamEnd,
  setReplyFailure,
  useReplyFailure,
} from "./chatSession";
import { messagesOptions, threadsOptions } from "./chatView";
import {
  insertMessage,
  placeMessages,
  removeMessages,
  type ThreadData,
} from "./threadData";

export const RECONNECT_DELAY_MS = 2000;
export const STALL_TIMEOUT_MS = CHAT_STREAM_HEARTBEAT_MS * 3;
export const RESYNC_AFTER_MS = 2000;

export function useChatStream(options: {
  after: string | undefined;
  enabled: boolean;
  onMessage?: (message: MessageDto) => void;
}) {
  const queryClient = useQueryClient();
  const [working, setWorking] = useState(false);
  const failedMessageId = useReplyFailure();

  const onEvent = useEffectEvent((event: ChatEventDto) => {
    if (event.type === "message") {
      const { message } = event;
      queryClient.setQueryData<ThreadData>(
        messagesOptions(threadRefOf(message.threadId)).queryKey,
        (data) => insertMessage(data, message),
      );
      setReplyFailure(undefined);
      options.onMessage?.(message);
    } else if (event.type === "status") {
      setWorking(event.working);
    } else if (event.type === "threads") {
      queryClient.setQueryData(threadsOptions.queryKey, event.threads);
    } else if (event.type === "moved") {
      const ids = new Set(event.messages.map((message) => message.id));
      for (const ref of event.from) {
        queryClient.setQueryData<ThreadData>(
          messagesOptions(ref).queryKey,
          (data) => removeMessages(data, ids),
        );
      }
      queryClient.setQueryData<ThreadData>(
        messagesOptions(event.to).queryKey,
        (data) => placeMessages(data, event.messages),
      );
    } else {
      setReplyFailure(event.messageId);
    }
  });
  const resync = useEffectEvent(() => {
    void queryClient.invalidateQueries({ queryKey: orpc.chat.list.key() });
  });
  const initialAfter = useEffectEvent(() => options.after);

  useEffect(() => {
    if (!options.enabled) return;
    const stop = new AbortController();
    let attempt = new AbortController();
    let wake: (() => void) | undefined;
    let skipWait = false;

    function reconnectNow() {
      if (wake === undefined) {
        skipWait = true;
        attempt.abort();
      } else {
        wake();
      }
    }
    function hidden() {
      return document.visibilityState === "hidden";
    }
    function handleVisibilityChange() {
      if (hidden()) {
        attempt.abort();
      } else {
        reconnectNow();
      }
    }

    function waitBeforeReconnect() {
      return new Promise<void>((resolve) => {
        const timer = hidden()
          ? undefined
          : setTimeout(done, RECONNECT_DELAY_MS);
        function done() {
          clearTimeout(timer);
          stop.signal.removeEventListener("abort", done);
          wake = undefined;
          resolve();
        }
        wake = done;
        stop.signal.addEventListener("abort", done);
      });
    }

    async function listen() {
      let after = initialAfter();
      const previousEnd = lastStreamEnd();
      let missed =
        previousEnd !== undefined && Date.now() - previousEnd > RESYNC_AFTER_MS;
      while (!stop.signal.aborted) {
        if (hidden()) {
          missed = true;
          await waitBeforeReconnect();
          continue;
        }
        attempt = new AbortController();
        const current = attempt;
        const forwardStop = () => {
          current.abort();
        };
        stop.signal.addEventListener("abort", forwardStop);
        let watchdog = setTimeout(() => {
          current.abort();
        }, STALL_TIMEOUT_MS);
        const consume = async () => {
          const events = await client.chat.stream(
            { after },
            { signal: current.signal },
          );
          if (missed) {
            missed = false;
            resync();
          }
          for await (const event of events) {
            clearTimeout(watchdog);
            watchdog = setTimeout(() => {
              current.abort();
            }, STALL_TIMEOUT_MS);
            if (event.type === "message") after = event.message.id;
            onEvent(event);
          }
        };
        const openedAt = Date.now();
        const ended = await consume().then(
          () => true,
          () => false,
        );
        if (ended && Date.now() - openedAt >= CHAT_STREAM_HEARTBEAT_MS) {
          skipWait = true;
        } else {
          missed = true;
        }
        clearTimeout(watchdog);
        stop.signal.removeEventListener("abort", forwardStop);
        if (stop.signal.aborted) return;
        if (skipWait) {
          skipWait = false;
        } else {
          await waitBeforeReconnect();
        }
      }
    }

    document.addEventListener("visibilitychange", handleVisibilityChange);
    window.addEventListener("online", reconnectNow);
    void listen();
    return () => {
      document.removeEventListener("visibilitychange", handleVisibilityChange);
      window.removeEventListener("online", reconnectNow);
      stop.abort();
      setLastStreamEnd(Date.now());
    };
  }, [options.enabled]);

  return { working, failedMessageId };
}
