import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { Outlet, useMatch, useRouterState } from "@tanstack/react-router";
import { cn } from "cn";
import { useEffect, useRef } from "react";

import { MAIN_THREAD } from "@/definitions/thread.defn";
import { clearShownNotifications } from "@/lib/push";

import { WIDE_SCREEN_QUERY } from "../-frame/breakpoints";
import { ChatPane } from "./ChatPane";
import { setMainUnread, takeComposerFocus } from "./chatSession";
import {
  marksMainUnread,
  messagesOptions,
  newestId,
  threadsOptions,
} from "./chatView";
import { StreamContext } from "./streamContext";
import { threadMessages } from "./threadData";
import { useChatStream } from "./useChatStream";

const MAIN_VIEW = { kind: "main" } as const;

function isChatPath(pathname: string) {
  return pathname === "/" || pathname.startsWith("/threads");
}

export function ChatLayout() {
  const mainMatch = useMatch({ from: "/_app/_chat/", shouldThrow: false });
  const panelOpen = mainMatch === undefined;
  const threads = useQuery(threadsOptions);
  const main = useInfiniteQuery(messagesOptions(MAIN_THREAD));
  const mainMessages = threadMessages(main.data);

  useEffect(() => {
    if (!panelOpen) setMainUnread(false);
  }, [panelOpen]);

  const stream = useChatStream({
    after: newestId([
      mainMessages.at(-1)?.id,
      ...(threads.data ?? []).map((entry) => entry.lastMessageId),
    ]),
    enabled: main.data !== undefined && !threads.isPending,
    onMessage: (message) => {
      const wide = window.matchMedia(WIDE_SCREEN_QUERY).matches;
      if (marksMainUnread(message, { panelOpen, wide })) setMainUnread(true);
    },
  });

  const rootRef = useRef<HTMLDivElement>(null);
  const pathname = useRouterState({
    select: (state) => state.resolvedLocation?.pathname,
  });
  const openingMessage = useRouterState({
    select: (state) =>
      (state.resolvedLocation?.search as { message?: string } | undefined)
        ?.message !== undefined,
  });
  const previousPathname = useRef(pathname);
  useEffect(() => {
    const previous = previousPathname.current;
    if (previous === pathname) return;
    previousPathname.current = pathname;
    if (
      previous === undefined ||
      !isChatPath(previous) ||
      pathname === undefined ||
      !isChatPath(pathname) ||
      openingMessage
    ) {
      return;
    }
    const root = rootRef.current;
    if (root === null) return;
    const target = panelOpen
      ? root.querySelector<HTMLElement>(
          takeComposerFocus()
            ? "[data-chat-panel] textarea"
            : "[data-panel-heading]",
        )
      : root.querySelector<HTMLElement>("h1");
    target?.focus();
  }, [pathname, panelOpen, openingMessage]);

  useEffect(() => {
    if (!("serviceWorker" in navigator)) return;
    function clear() {
      if (document.visibilityState === "visible") {
        void clearShownNotifications().catch(() => undefined);
      }
    }
    clear();
    document.addEventListener("visibilitychange", clear);
    return () => {
      document.removeEventListener("visibilitychange", clear);
    };
  }, []);

  return (
    <StreamContext value={stream}>
      <div ref={rootRef} data-chat-sheets="" className="flex h-full md:gap-2">
        <div
          className={cn(
            "min-w-0 flex-1",
            panelOpen ? "hidden md:flex" : "flex",
          )}
        >
          <ChatPane
            view={MAIN_VIEW}
            focusMessageId={mainMatch?.search.message}
          />
        </div>
        {panelOpen && (
          <div className="flex min-w-0 flex-1 md:w-[26rem] md:flex-none lg:w-[30rem]">
            <Outlet />
          </div>
        )}
      </div>
    </StreamContext>
  );
}
