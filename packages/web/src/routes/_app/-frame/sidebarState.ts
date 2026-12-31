import { createIsomorphicFn } from "@tanstack/react-start";
import { getCookie } from "@tanstack/react-start/server";
import { useSyncExternalStore } from "react";

const COOKIE = "sidebar-collapsed";
const MAX_AGE_SECONDS = 31_536_000;
const listeners = new Set<() => void>();

function readCollapsed(): boolean {
  return document.cookie.split("; ").includes(`${COOKIE}=1`);
}

const readInitialCollapsed = createIsomorphicFn()
  .server(() => getCookie(COOKIE) === "1")
  .client(readCollapsed);

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useSidebarCollapsed(): boolean {
  return useSyncExternalStore(subscribe, readCollapsed, readInitialCollapsed);
}

export function setSidebarCollapsed(collapsed: boolean) {
  document.cookie = `${COOKIE}=${collapsed ? "1" : "0"}; path=/; max-age=${String(MAX_AGE_SECONDS)}; samesite=lax`;
  for (const listener of listeners) listener();
}
