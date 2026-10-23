import {
  createFileRoute,
  Outlet,
  useMatch,
  useNavigate,
  useRouterState,
} from "@tanstack/react-router";
import { Activity, useEffect, useRef, useState } from "react";

import { registerServiceWorker } from "@/lib/push";

import { ChatPage } from "./_app/-chat/ChatPage";
import { MobileBar } from "./_app/-frame/MobileBar";
import { NavRail } from "./_app/-frame/NavRail";
import { visiblePageHeading } from "./_app/-frame/pageHeading";

export const Route = createFileRoute("/_app")({
  component: AppFrame,
});

function AppFrame() {
  const onChat = useMatch({ from: "/_app/", shouldThrow: false }) !== undefined;
  const [chatMounted, setChatMounted] = useState(onChat);
  if (onChat && !chatMounted) setChatMounted(true);
  const pathname = useRouterState({
    select: (state) => state.resolvedLocation?.pathname,
  });
  const previousPathname = useRef(pathname);
  const openingMessage = useRef(false);
  const navigate = useNavigate();

  useEffect(() => {
    if (!("serviceWorker" in navigator)) return;
    void registerServiceWorker().catch(() => undefined);
    function handleMessage(event: MessageEvent<unknown>) {
      const url = openMessageUrl(event.data);
      if (url === undefined) return;
      openingMessage.current =
        new URL(url, window.location.origin).pathname !==
        window.location.pathname;
      void navigate({ href: url });
    }
    navigator.serviceWorker.addEventListener("message", handleMessage);
    return () => {
      navigator.serviceWorker.removeEventListener("message", handleMessage);
    };
  }, [navigate]);

  useEffect(() => {
    const previous = previousPathname.current;
    if (previous === pathname) return;
    previousPathname.current = pathname;
    if (sameSection(previous, pathname)) return;
    if (openingMessage.current) {
      openingMessage.current = false;
      return;
    }
    visiblePageHeading()?.focus();
  }, [pathname]);

  return (
    <div className="flex h-dvh bg-background md:bg-sidebar">
      <NavRail />
      <div className="relative flex min-w-0 flex-1 flex-col md:py-2 md:pe-2">
        <MobileBar />
        <main className="relative min-h-0 flex-1 bg-background md:overflow-hidden md:rounded-2xl md:shadow-md">
          {chatMounted && (
            <Activity mode={onChat ? "visible" : "hidden"}>
              <ChatPage />
            </Activity>
          )}
          <Outlet />
        </main>
      </div>
    </div>
  );
}

function sameSection(
  previous: string | undefined,
  next: string | undefined,
): boolean {
  if (previous === undefined || next === undefined) return false;
  const section = (pathname: string) => pathname.split("/")[1] ?? "";
  return section(previous) !== "" && section(previous) === section(next);
}

function openMessageUrl(data: unknown): string | undefined {
  if (typeof data !== "object" || data === null) return undefined;
  const { type, url } = data as { type?: unknown; url?: unknown };
  if (type !== "openMessage" || typeof url !== "string") return undefined;
  return url.startsWith("/") && !url.startsWith("//") ? url : undefined;
}
