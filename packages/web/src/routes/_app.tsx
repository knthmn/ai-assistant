import {
  createFileRoute,
  Outlet,
  useMatch,
  useNavigate,
  useRouterState,
} from "@tanstack/react-router";
import { useEffect, useRef } from "react";

import { registerServiceWorker } from "@/lib/push";

import { onSignedOutElsewhere } from "./_app/-chat/chatSession";
import { MobileBar } from "./_app/-frame/MobileBar";
import { NavRail } from "./_app/-frame/NavRail";
import { visiblePageHeading } from "./_app/-frame/pageHeading";
import { useChatSummary } from "./_app/-frame/useChatSummary";

export const Route = createFileRoute("/_app")({
  component: AppFrame,
});

function AppFrame() {
  const pathname = useRouterState({
    select: (state) => state.resolvedLocation?.pathname,
  });
  const previousPathname = useRef(pathname);
  const openingMessage = useRef(false);
  const navigate = useNavigate();
  const inChat =
    useMatch({ from: "/_app/_chat", shouldThrow: false }) !== undefined;
  const chatSummary = useChatSummary(!inChat);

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

  useEffect(
    () =>
      onSignedOutElsewhere(() => {
        window.location.assign("/login");
      }),
    [],
  );

  useEffect(() => {
    const previous = previousPathname.current;
    if (previous === pathname) return;
    previousPathname.current = pathname;
    const opening = openingMessage.current;
    openingMessage.current = false;
    if (sameSection(previous, pathname) || opening) return;
    visiblePageHeading()?.focus();
  }, [pathname]);

  return (
    <div className="flex h-dvh bg-background md:bg-sidebar">
      <NavRail chatSummary={chatSummary} />
      <div className="relative flex min-w-0 flex-1 flex-col md:py-2 md:pe-2">
        <MobileBar chatSummary={chatSummary} />
        <main className="relative min-h-0 flex-1 bg-background md:overflow-hidden md:rounded-2xl md:border md:has-data-chat-sheets:rounded-none md:has-data-chat-sheets:border-0 md:has-data-chat-sheets:bg-transparent">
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
  const section = (pathname: string) => {
    const first = pathname.split("/")[1] ?? "";
    return first === "threads" ? "" : first;
  };
  if (section(previous) === "" && section(next) === "") return true;
  return section(previous) !== "" && section(previous) === section(next);
}

function openMessageUrl(data: unknown): string | undefined {
  if (typeof data !== "object" || data === null) return undefined;
  const { type, url } = data as { type?: unknown; url?: unknown };
  if (type !== "openMessage" || typeof url !== "string") return undefined;
  return url.startsWith("/") && !url.startsWith("//") ? url : undefined;
}
