import {
  type RouterHistory,
  useNavigate,
  useRouter,
} from "@tanstack/react-router";
import { type MouseEvent, useCallback, useEffect } from "react";

import { WIDE_SCREEN_QUERY } from "./breakpoints";
import { isPlainClick } from "./navItems";

const pathnames = new Map<number, string>();

function isPanelPath(pathname: string | undefined): boolean {
  return (
    pathname !== undefined &&
    (pathname.startsWith("/threads") || pathname === "/media")
  );
}

function stepsToMain(index: number): number | undefined {
  let below = index - 1;
  while (isPanelPath(pathnames.get(below))) below -= 1;
  return pathnames.get(below) === "/" ? below - index : undefined;
}

function returnToMain(
  history: RouterHistory,
  navigate: ReturnType<typeof useNavigate>,
) {
  const steps = stepsToMain(history.location.state.__TSR_index);
  if (steps === undefined) void navigate({ to: "/", replace: true });
  else history.go(steps);
}

export function useTrackedHistory() {
  const router = useRouter();
  const navigate = useNavigate();
  useEffect(() => {
    let previous = router.history.location.pathname;
    pathnames.set(router.history.location.state.__TSR_index, previous);
    return router.history.subscribe(({ location, action }) => {
      const left = previous;
      previous = location.pathname;
      pathnames.set(location.state.__TSR_index, previous);
      if (
        action.type === "BACK" &&
        left.startsWith("/threads/") &&
        left !== previous &&
        previous !== "/" &&
        !window.matchMedia(WIDE_SCREEN_QUERY).matches
      ) {
        returnToMain(router.history, navigate);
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
      returnToMain(router.history, navigate);
    },
    [router, navigate],
  );
}
