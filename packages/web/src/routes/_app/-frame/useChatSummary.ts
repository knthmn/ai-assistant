import { useEffect, useState } from "react";

import type { ChatSummaryDto } from "@/definitions/message.defn";
import { client } from "@/lib/orpc";

import { RECONNECT_DELAY_MS, STALL_TIMEOUT_MS } from "../-chat/useChatStream";

function wait(ms: number, signal: AbortSignal) {
  return new Promise<void>((resolve) => {
    const timer = setTimeout(done, ms);
    function done() {
      clearTimeout(timer);
      signal.removeEventListener("abort", done);
      resolve();
    }
    signal.addEventListener("abort", done);
  });
}

export function useChatSummary(enabled: boolean): ChatSummaryDto | undefined {
  const [summary, setSummary] = useState<ChatSummaryDto>();

  useEffect(() => {
    if (!enabled) return;
    const stop = new AbortController();

    async function listen() {
      while (!stop.signal.aborted) {
        const attempt = new AbortController();
        const abortAttempt = () => {
          attempt.abort();
        };
        stop.signal.addEventListener("abort", abortAttempt);
        let watchdog = setTimeout(abortAttempt, STALL_TIMEOUT_MS);
        try {
          const events = await client.chat.summary(undefined, {
            signal: attempt.signal,
          });
          for await (const event of events) {
            clearTimeout(watchdog);
            watchdog = setTimeout(abortAttempt, STALL_TIMEOUT_MS);
            setSummary(event);
          }
        } catch {
          setSummary(undefined);
        } finally {
          clearTimeout(watchdog);
          stop.signal.removeEventListener("abort", abortAttempt);
        }
        if (!stop.signal.aborted) await wait(RECONNECT_DELAY_MS, stop.signal);
      }
    }

    void listen();
    return () => {
      stop.abort();
      setSummary(undefined);
    };
  }, [enabled]);

  return enabled ? summary : undefined;
}
