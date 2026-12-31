import { useEffect } from "react";

import { CHAT_STREAM_HEARTBEAT_MS } from "@/definitions/message.defn";
import type { ThreadSummaryDto } from "@/definitions/thread.defn";
import { client } from "@/lib/orpc";

import { setNavigationState } from "../-chat/chatSession";
import {
  liveStatusConnecting,
  onLiveStatusRetry,
  receiveLiveStatus,
} from "../-chat/liveStatusStore";
import { RECONNECT_DELAY_MS, STALL_TIMEOUT_MS } from "../-chat/useChatStream";

function wait(ms: number, signal: AbortSignal) {
  return new Promise<void>((resolve) => {
    if (signal.aborted) {
      resolve();
      return;
    }
    const timer = setTimeout(done, ms);
    function done() {
      clearTimeout(timer);
      signal.removeEventListener("abort", done);
      resolve();
    }
    signal.addEventListener("abort", done);
  });
}

export function useChatSummary(enabled: boolean) {
  useEffect(() => {
    if (!enabled) return;
    const stop = new AbortController();
    let retry = new AbortController();
    let attempt = new AbortController();
    function abortCurrent() {
      attempt.abort();
    }
    function reconnectNow() {
      attempt.abort();
      retry.abort();
    }
    const removeRetry = onLiveStatusRetry(reconnectNow);
    window.addEventListener("online", reconnectNow);
    window.addEventListener("offline", abortCurrent);

    async function listen() {
      let missed = true;
      while (!stop.signal.aborted) {
        liveStatusConnecting({ missed });
        missed = true;
        const openedAt = Date.now();
        const current = new AbortController();
        attempt = current;
        const abortAttempt = () => {
          current.abort();
        };
        stop.signal.addEventListener("abort", abortAttempt);
        let watchdog = setTimeout(abortAttempt, STALL_TIMEOUT_MS);
        let threads: readonly ThreadSummaryDto[] | undefined;
        try {
          const events = await client.chat.summary(undefined, {
            signal: current.signal,
          });
          for await (const event of events) {
            clearTimeout(watchdog);
            watchdog = setTimeout(abortAttempt, STALL_TIMEOUT_MS);
            threads = event.threads ?? threads;
            if (threads !== undefined) {
              setNavigationState({ mainUnread: event.mainUnread, threads });
            }
            receiveLiveStatus(event.status);
          }
          missed = Date.now() - openedAt < CHAT_STREAM_HEARTBEAT_MS;
        } catch {
          if (stop.signal.aborted) return;
        } finally {
          clearTimeout(watchdog);
          stop.signal.removeEventListener("abort", abortAttempt);
        }
        if (stop.signal.aborted) return;
        if (!missed) continue;
        liveStatusConnecting({ missed });
        await wait(
          RECONNECT_DELAY_MS,
          AbortSignal.any([stop.signal, retry.signal]),
        );
        retry = new AbortController();
      }
    }

    void listen();
    return () => {
      removeRetry();
      window.removeEventListener("online", reconnectNow);
      window.removeEventListener("offline", abortCurrent);
      stop.abort();
      liveStatusConnecting({ missed: true });
    };
  }, [enabled]);
}
