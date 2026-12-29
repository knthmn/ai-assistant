import { useNavigate, useRouter } from "@tanstack/react-router";
import { type MouseEvent, useCallback, useEffect } from "react";

import { isPlainClick } from "./navItems";

const pathnames = new Map<number, string>();

export function useTrackedHistory() {
  const router = useRouter();
  useEffect(() => {
    function record() {
      const { pathname, state } = router.history.location;
      pathnames.set(state.__TSR_index, pathname);
    }
    record();
    return router.history.subscribe(record);
  }, [router]);
}

export function useReturnToMain() {
  const router = useRouter();
  const navigate = useNavigate();
  return useCallback(
    (event: MouseEvent<HTMLAnchorElement>) => {
      if (!isPlainClick(event)) return;
      event.preventDefault();
      const index = router.history.location.state.__TSR_index;
      if (pathnames.get(index - 1) === "/") router.history.back();
      else void navigate({ to: "/", replace: true });
    },
    [router, navigate],
  );
}
