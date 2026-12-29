import {
  type RouterHistory,
  useNavigate,
  useRouter,
} from "@tanstack/react-router";
import { type MouseEvent, useCallback, useEffect } from "react";

import { WIDE_SCREEN_QUERY } from "./breakpoints";
import { isPlainClick } from "./navItems";

type Entry = { pathname: string; browser: boolean };

const entries = new Map<number, Entry>();

function entryOf({ pathname, search }: RouterHistory["location"]): Entry {
  return {
    pathname,
    browser: new URLSearchParams(search).get("browser") === "true",
  };
}

function isPassedOver(entry: Entry | undefined, browser: boolean): boolean {
  if (entry === undefined) return false;
  return (
    entry.pathname.startsWith("/threads") ||
    entry.pathname === "/media" ||
    (entry.pathname === "/" && entry.browser && !browser)
  );
}

function stepsToMain(index: number, browser: boolean): number | undefined {
  let below = index - 1;
  while (isPassedOver(entries.get(below), browser)) below -= 1;
  const entry = entries.get(below);
  return entry?.pathname === "/" && entry.browser === browser
    ? below - index
    : undefined;
}

function returnToMain(
  history: RouterHistory,
  navigate: ReturnType<typeof useNavigate>,
  browser: boolean,
) {
  const steps = stepsToMain(history.location.state.__TSR_index, browser);
  if (steps === undefined) void navigate({ to: "/", replace: true });
  else history.go(steps);
}

export function useTrackedHistory() {
  const router = useRouter();
  const navigate = useNavigate();
  useEffect(() => {
    const { history } = router;
    let current = entryOf(history.location);
    entries.set(history.location.state.__TSR_index, current);
    return history.subscribe(({ location, action }) => {
      const left = current;
      current = entryOf(location);
      entries.set(location.state.__TSR_index, current);
      const onMain = current.pathname === "/" && !current.browser;
      if (
        action.type === "BACK" &&
        left.pathname.startsWith("/threads/") &&
        left.pathname !== current.pathname &&
        !onMain &&
        !window.matchMedia(WIDE_SCREEN_QUERY).matches
      ) {
        returnToMain(history, navigate, false);
      }
    });
  }, [router, navigate]);
}

export function useReturnToMain() {
  const router = useRouter();
  const navigate = useNavigate();
  return useCallback(
    (event: MouseEvent<HTMLAnchorElement>) => {
      if (!isPlainClick(event)) return;
      event.preventDefault();
      const { history } = router;
      returnToMain(history, navigate, entryOf(history.location).browser);
    },
    [router, navigate],
  );
}
