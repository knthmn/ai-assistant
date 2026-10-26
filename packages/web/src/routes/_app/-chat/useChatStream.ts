import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useEffectEvent, useState } from "react";

import {
  CHAT_STREAM_HEARTBEAT_MS,
  type ChatEventDto,
} from "@/definitions/message.defn";
import { client } from "@/lib/orpc";

import { setReplyFailure, useReplyFailure } from "./chatSession";
import { insertMessage, type ThreadData } from "./threadData";

export const RECONNECT_DELAY_MS = 2000;
export const STALL_TIMEOUT_MS = CHAT_STREAM_HEARTBEAT_MS * 3;

export function useChatStream(options: {
  queryKey: readonly unknown[];
  after: string | undefined;
  enabled: boolean;
}) {
  const queryClient = useQueryClient();
  const [working, setWorking] = useState(false);
  const failedMessageId = useReplyFailure();

  const onEvent = useEffectEvent((event: ChatEventDto) => {
    if (event.type === "message") {
      queryClient.setQueryData<ThreadData>(options.queryKey, (data) =>
        insertMessage(data, event.message),
      );
      setReplyFailure(undefined);
    } else if (event.type === "status") {
      setWorking(event.working);
    } else {
      setReplyFailure(event.messageId);
    }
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
      while (!stop.signal.aborted) {
        if (hidden()) {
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
    };
  }, [options.enabled]);

  return { working, failedMessageId };
}
