import { Trans } from "@lingui/react/macro";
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
import { visiblePageHeading } from "./_app/-frame/pageHeading";
import { SidebarNav } from "./_app/-frame/SidebarNav";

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
    if (previousPathname.current === pathname) return;
    previousPathname.current = pathname;
    if (openingMessage.current) {
      openingMessage.current = false;
      return;
    }
    visiblePageHeading()?.focus();
  }, [pathname]);

  return (
    <div className="flex h-dvh">
      <aside className="hidden w-60 shrink-0 flex-col gap-4 border-r p-3 md:flex">
        <p className="px-2.5 py-2 font-semibold">
          <Trans>AI Assistant</Trans>
        </p>
        <SidebarNav />
      </aside>
      <div className="flex min-w-0 flex-1 flex-col">
        <MobileBar />
        <main className="min-h-0 flex-1">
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

function openMessageUrl(data: unknown): string | undefined {
  if (typeof data !== "object" || data === null) return undefined;
  const { type, url } = data as { type?: unknown; url?: unknown };
  if (type !== "openMessage" || typeof url !== "string") return undefined;
  return url.startsWith("/") && !url.startsWith("//") ? url : undefined;
}
