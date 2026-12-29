import { type InfiniteData, useQueryClient } from "@tanstack/react-query";
import { useEffect, useEffectEvent, useState } from "react";

import type { LinkPageDto } from "@/definitions/link.defn";
import {
  CHAT_STREAM_HEARTBEAT_MS,
  type ChatEventDto,
} from "@/definitions/message.defn";
import { threadRefOf } from "@/definitions/thread.defn";
import { client, orpc } from "@/lib/orpc";

import {
  lastStreamEnd,
  setLastStreamEnd,
  setNavigationState,
  setReplyFailure,
  useReplyFailure,
} from "./chatSession";
import { messagesOptions, threadsOptions } from "./chatView";
import {
  liveStatusConnecting,
  liveStatusHeard,
  liveStatusPaused,
  onLiveStatusRetry,
  receiveLiveStatus,
} from "./liveStatusStore";
import { setLinkPreview } from "./mediaBrowser";
import {
  insertMessage,
  markRead,
  placeMessages,
  removeMessages,
  knownEdit,
  setLinkCard,
  type ThreadData,
  updateMessage,
} from "./threadData";

export const RECONNECT_DELAY_MS = 2000;
export const STALL_TIMEOUT_MS = CHAT_STREAM_HEARTBEAT_MS * 3;
export const RESYNC_AFTER_MS = 2000;
const MAY_HAVE_LINK = /https?:|www\./iu;

export function useChatStream(options: {
  after: string | undefined;
  enabled: boolean;
}) {
  const queryClient = useQueryClient();
  const [mainRead, setMainRead] = useState<{
    unread: boolean;
    readUpToId: string | null;
  }>();
  const failedMessageId = useReplyFailure();

  const onEvent = useEffectEvent((event: ChatEventDto) => {
    if (
      event.type === "updated" &&
      knownEdit(
        queryClient.getQueriesData<ThreadData>({
          queryKey: orpc.chat.list.key(),
        }),
        event.message,
      )
    ) {
      return;
    }
    if (
      event.type === "moved" ||
      ((event.type === "message" || event.type === "updated") &&
        event.message.files.length > 0)
    ) {
      void queryClient.invalidateQueries({ queryKey: orpc.chat.media.key() });
    }
    if (
      event.type === "moved" ||
      event.type === "updated" ||
      (event.type === "message" && MAY_HAVE_LINK.test(event.message.text))
    ) {
      void queryClient.invalidateQueries({ queryKey: orpc.chat.links.key() });
    }
    if (
      event.type === "moved" ||
      event.type === "updated" ||
      (event.type === "message" && event.message.text !== "")
    ) {
      void queryClient.invalidateQueries({ queryKey: orpc.chat.search.key() });
    }
    if (event.type === "message") {
      const { message } = event;
      queryClient.setQueryData<ThreadData>(
        messagesOptions(threadRefOf(message.threadId)).queryKey,
        (data) => insertMessage(data, message),
      );
      setReplyFailure(undefined);
    } else if (event.type === "updated") {
      queryClient.setQueriesData<ThreadData>(
        { queryKey: orpc.chat.list.key() },
        (data) => updateMessage(data, event.message),
      );
    } else if (event.type === "status") {
      receiveLiveStatus(event);
    } else if (event.type === "read") {
      queryClient.setQueriesData<ThreadData>(
        { queryKey: orpc.chat.list.key() },
        (data) => markRead(data, event.messages),
      );
    } else if (event.type === "threads") {
      queryClient.setQueryData(threadsOptions.queryKey, event.threads);
      setNavigationState({
        mainUnread: event.mainUnread,
        threads: event.threads,
      });
      setMainRead({
        unread: event.mainUnread,
        readUpToId: event.mainReadUpToId,
      });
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
    } else if (event.type === "linkPreview") {
      for (const entry of event.messages) {
        queryClient.setQueryData<ThreadData>(
          messagesOptions(threadRefOf(entry.threadId)).queryKey,
          (data) => setLinkCard(data, entry.id, entry.linkCard),
        );
      }
      queryClient.setQueriesData<InfiniteData<LinkPageDto>>(
        { queryKey: orpc.chat.links.key() },
        (data) => setLinkPreview(data, event.preview),
      );
    } else {
      setReplyFailure(event.messageId);
    }
  });
  const resync = useEffectEvent(() => {
    void queryClient.invalidateQueries({ queryKey: orpc.chat.list.key() });
    void queryClient.invalidateQueries({ queryKey: orpc.chat.search.key() });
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
    function handleOffline() {
      attempt.abort();
    }
    function hidden() {
      return document.visibilityState === "hidden";
    }
    function handleVisibilityChange() {
      if (hidden()) {
        setMainRead(undefined);
        liveStatusPaused();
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
        liveStatusConnecting({ missed });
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
            liveStatusHeard();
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
        if (!hidden()) liveStatusConnecting({ missed });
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
    const removeRetry = onLiveStatusRetry(reconnectNow);
    void listen();
    return () => {
      document.removeEventListener("visibilitychange", handleVisibilityChange);
      window.removeEventListener("online", reconnectNow);
      window.removeEventListener("offline", handleOffline);
      removeRetry();
      stop.abort();
      setMainRead(undefined);
      liveStatusConnecting({ missed: true });
      setLastStreamEnd(Date.now());
    };
  }, [options.enabled]);

  return {
    mainUnread: mainRead?.unread === true,
    mainReadUpToId: mainRead?.readUpToId,
    readFresh: mainRead !== undefined,
    failedMessageId,
  };
}
