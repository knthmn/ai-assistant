import { useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useRef, useState } from "react";

import { CHAT_STREAM_HEARTBEAT_MS } from "@/definitions/message.defn";
import { client } from "@/lib/orpc";

import { LOST_AFTER_MS } from "../-chat/liveStatusStore";

export const activityQueryKey = ["activity"] as const;
export const RECONNECT_DELAY_MS = 2000;
export const STALL_TIMEOUT_MS = CHAT_STREAM_HEARTBEAT_MS * 3;

export type ActivityConnection = {
  lost: boolean;
  heardAt: number | undefined;
  reconnect: () => void;
};

export function useActivityStream(): ActivityConnection {
  const queryClient = useQueryClient();
  const [connection, setConnection] = useState<
    Pick<ActivityConnection, "lost" | "heardAt">
  >({ lost: false, heardAt: undefined });
  const reconnectRef = useRef<() => void>(undefined);

  useEffect(() => {
    const stop = new AbortController();
    let attempt = new AbortController();
    let wake: (() => void) | undefined;
    let skipWait = false;
    let knownLatestId: string | null | undefined;
    let heardAt: number | undefined;
    let lostTimer: ReturnType<typeof setTimeout> | undefined;

    function stopLostTimer() {
      clearTimeout(lostTimer);
      lostTimer = undefined;
    }
    function startLostTimer() {
      lostTimer ??= setTimeout(() => {
        setConnection({ lost: true, heardAt });
      }, LOST_AFTER_MS);
    }
    function heard() {
      heardAt = Date.now();
      stopLostTimer();
      setConnection((previous) =>
        previous.lost ? { lost: false, heardAt: undefined } : previous,
      );
    }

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
    function handleOffline() {
      attempt.abort();
    }
    function handleVisibilityChange() {
      if (hidden()) {
        stopLostTimer();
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
        startLostTimer();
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
            heard();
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
        if (!hidden()) startLostTimer();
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
    window.addEventListener("offline", handleOffline);
    reconnectRef.current = reconnectNow;
    void listen();
    return () => {
      stopLostTimer();
      document.removeEventListener("visibilitychange", handleVisibilityChange);
      window.removeEventListener("online", reconnectNow);
      window.removeEventListener("offline", handleOffline);
      stop.abort();
    };
  }, [queryClient]);

  const reconnect = useCallback(() => {
    reconnectRef.current?.();
  }, []);
  return { ...connection, reconnect };
}
