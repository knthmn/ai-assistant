import { useQueryClient } from "@tanstack/react-query";
import { useEffect } from "react";

import { CHAT_STREAM_HEARTBEAT_MS } from "@/definitions/message.defn";
import { client } from "@/lib/orpc";

export const activityQueryKey = ["activity"] as const;
export const RECONNECT_DELAY_MS = 2000;
export const STALL_TIMEOUT_MS = CHAT_STREAM_HEARTBEAT_MS * 3;

export function useActivityStream() {
  const queryClient = useQueryClient();

  useEffect(() => {
    const stop = new AbortController();
    let attempt = new AbortController();
    let wake: (() => void) | undefined;
    let skipWait = false;
    let knownLatestId: string | null | undefined;

    function invalidate() {
      void queryClient.invalidateQueries({ queryKey: activityQueryKey });
    }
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
        let opened = false;
        const consume = async () => {
          const events = await client.activity.stream(undefined, {
            signal: current.signal,
          });
          for await (const event of events) {
            clearTimeout(watchdog);
            watchdog = setTimeout(() => {
              current.abort();
            }, STALL_TIMEOUT_MS);
            opened = true;
            if (event.type === "ready") {
              if (knownLatestId !== event.latestId) invalidate();
              knownLatestId = event.latestId;
            } else if (event.type === "changed") {
              knownLatestId = undefined;
              invalidate();
            }
          }
        };
        const ended = await consume().then(
          () => true,
          () => false,
        );
        clearTimeout(watchdog);
        stop.signal.removeEventListener("abort", forwardStop);
        if (stop.signal.aborted) return;
        if (ended && opened) skipWait = true;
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
  }, [queryClient]);
}
