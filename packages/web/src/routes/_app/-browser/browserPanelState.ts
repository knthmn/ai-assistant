import {
  type HistoryState,
  type LinkProps,
  useMatch,
  useNavigate,
  useRouter,
  useSearch,
} from "@tanstack/react-router";
import { type MouseEvent, useCallback } from "react";

import {
  isTopOverlay,
  withOverlay,
  withoutOverlay,
} from "../-chat/overlayHistory";
import { useMediaQuery } from "../-chat/useMediaQuery";
import { BROWSER_BESIDE_QUERY } from "../-frame/breakpoints";
import { isPlainClick, type NavLinkClick } from "../-frame/navItems";

const OPENED_KEY = "browserOpened";

export function useBrowserOpen(): boolean {
  return useSearch({
    strict: false,
    select: (search) => search.browser === true,
  });
}

export function useChatCovered(): boolean {
  const beside = useMediaQuery(BROWSER_BESIDE_QUERY);
  return useBrowserOpen() && !beside;
}

export function useCloseBrowser() {
  const router = useRouter();
  const navigate = useNavigate();
  return useCallback(() => {
    if (isTopOverlay(router.history.location.state, OPENED_KEY)) {
      router.history.back();
      return;
    }
    void navigate({
      to: ".",
      search: (previous) => ({ ...previous, browser: undefined }),
      state: (previous) => withoutOverlay(previous, OPENED_KEY),
      resetScroll: false,
      replace: true,
    });
  }, [router, navigate]);
}

export function browserStaysBesideChat(): boolean {
  return (
    typeof document !== "undefined" &&
    document.documentElement.dataset["hydrated"] === "true" &&
    window.matchMedia(BROWSER_BESIDE_QUERY).matches
  );
}

export function useBrowserLink(onLinkClick?: NavLinkClick) {
  const open = useBrowserOpen();
  const close = useCloseBrowser();
  const inChat =
    useMatch({ from: "/_app/_chat", shouldThrow: false }) !== undefined;
  const link = inChat
    ? {
        to: ".",
        search: (previous: Record<string, unknown>) => ({
          ...previous,
          browser: open ? undefined : true,
        }),
        state: (previous: HistoryState) =>
          withOverlay(previous, OPENED_KEY, true),
      }
    : { to: "/", search: { browser: true } };
  function onClick(event: MouseEvent<HTMLAnchorElement>) {
    if (open && isPlainClick(event)) {
      event.preventDefault();
      close();
    }
    onLinkClick?.(event);
  }
  return {
    open,
    props: {
      ...(link as Pick<LinkProps, "to" | "search" | "state">),
      activeOptions: { exact: true },
      onClick,
    },
  };
}
