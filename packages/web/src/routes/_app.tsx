import { Trans } from "@lingui/react/macro";
import {
  createFileRoute,
  Outlet,
  useMatch,
  useRouterState,
} from "@tanstack/react-router";
import { Activity, useEffect, useRef, useState } from "react";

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

  useEffect(() => {
    if (previousPathname.current === pathname) return;
    previousPathname.current = pathname;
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
