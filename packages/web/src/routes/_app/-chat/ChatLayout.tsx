import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import {
  Outlet,
  useMatch,
  useRouterState,
  useSearch,
} from "@tanstack/react-router";
import { cn } from "cn";
import { useEffect, useRef } from "react";

import { MAIN_THREAD } from "@/definitions/thread.defn";
import { clearShownNotifications, pushSupport } from "@/lib/push";

import { SPLIT_CHAT_QUERY } from "../-frame/breakpoints";
import { ChatPane } from "./ChatPane";
import { takeComposerFocus } from "./chatSession";
import { messagesOptions, newestId, threadsOptions } from "./chatView";
import { viewerList } from "./mediaBrowser";
import { MediaViewer } from "./MediaViewer";
import {
  MEDIA_FROM_LIST,
  MediaViewerContext,
  useMediaViewerControls,
} from "./mediaViewerControls";
import { StreamContext } from "./streamContext";
import { threadMessages } from "./threadData";
import { useChatStream } from "./useChatStream";
import { useMediaQuery } from "./useMediaQuery";

const MAIN_VIEW = { kind: "main" } as const;

function isChatPath(pathname: string) {
  return (
    pathname === "/" || pathname.startsWith("/threads") || pathname === "/media"
  );
}

export function ChatLayout() {
  const mainMatch = useMatch({ from: "/_app/_chat/", shouldThrow: false });
  const panelOpen = mainMatch === undefined;
  const split = useMediaQuery(SPLIT_CHAT_QUERY);
  const threads = useQuery(threadsOptions);
  const main = useInfiniteQuery(messagesOptions(MAIN_THREAD));
  const mainMessages = threadMessages(main.data);

  const stream = useChatStream({
    after: newestId([
      mainMessages.at(-1)?.id,
      ...(threads.data ?? []).map((entry) => entry.lastMessageId),
    ]),
    enabled: main.data !== undefined && !threads.isPending,
  });

  const media = useSearch({
    from: "/_app/_chat",
    select: (search) => search.media,
  });
  const fromList = useSearch({
    from: "/_app/_chat",
    select: (search) => search.mediaFrom === MEDIA_FROM_LIST,
  });
  const browserSearch = useMatch({
    from: "/_app/_chat/media",
    shouldThrow: false,
    select: (match) => match.search,
  });
  const list =
    fromList && browserSearch !== undefined
      ? viewerList(browserSearch)
      : undefined;
  const mediaControls = useMediaViewerControls();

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
    if (pushSupport() === "unsupported") return;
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
      <MediaViewerContext value={mediaControls.open}>
        <div
          ref={rootRef}
          data-chat-sheets=""
          className="flex h-full split:gap-2"
        >
          <div
            className={cn(
              "min-w-0 flex-1",
              panelOpen ? "hidden split:flex" : "flex",
            )}
          >
            <ChatPane
              view={MAIN_VIEW}
              hidden={panelOpen && !split}
              focusMessageId={mainMatch?.search.message}
            />
          </div>
          {panelOpen && (
            <div className="flex min-w-0 flex-1">
              <Outlet />
            </div>
          )}
        </div>
        <MediaViewer
          mediaId={media}
          list={list}
          controls={mediaControls}
          threads={threads.data ?? []}
        />
      </MediaViewerContext>
    </StreamContext>
  );
}
