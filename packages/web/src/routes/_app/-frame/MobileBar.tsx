import { Drawer } from "@base-ui/react/drawer";
import { Trans, useLingui } from "@lingui/react/macro";
import { useMatch, useNavigate } from "@tanstack/react-router";
import { MenuIcon, XIcon } from "lucide-react";
import { type MouseEvent, useEffect, useId, useRef, useState } from "react";

import { Button } from "@/components/ui/button";

import { useChatCovered } from "../-browser/browserPanelState";
import { anyUnread, useNavigationState } from "../-chat/chatSession";
import { AppLogo } from "./AppLogo";
import { WIDE_SCREEN_QUERY } from "./breakpoints";
import { isPlainClick } from "./navItems";
import { visiblePageHeading } from "./pageHeading";
import { SidebarNav } from "./SidebarNav";

type CloseReason = "navigate" | "wide" | null;

export function MobileBar() {
  const [open, setOpen] = useState(false);
  const statusId = useId();
  const closeReason = useRef<CloseReason>(null);
  const { t } = useLingui();
  const navigate = useNavigate();
  const unread = anyUnread(useNavigationState());
  const covered = useChatCovered();
  const chat = useMatch({ from: "/_app/_chat", shouldThrow: false });
  const chatMain = useMatch({ from: "/_app/_chat/", shouldThrow: false });
  const inChatPanel = chat !== undefined && chatMain === undefined;

  useEffect(() => {
    if (!open) return;
    const wide = window.matchMedia(WIDE_SCREEN_QUERY);
    function closeWhenWide() {
      if (!wide.matches) return;
      closeReason.current = "wide";
      setOpen(false);
    }
    wide.addEventListener("change", closeWhenWide);
    return () => {
      wide.removeEventListener("change", closeWhenWide);
    };
  }, [open]);

  function handleOpenChange(next: boolean) {
    if (next) closeReason.current = null;
    setOpen(next);
  }

  function handleLinkClick(event: MouseEvent<HTMLAnchorElement>) {
    if (!isPlainClick(event)) return;
    const link = event.currentTarget;
    if (link.getAttribute("aria-current") !== "page") {
      closeReason.current = "navigate";
      if (chatMain === undefined && link.pathname.startsWith("/threads")) {
        event.preventDefault();
        const href = link.pathname;
        void navigate({ to: "/" }).then(() => navigate({ href }));
      }
    }
    setOpen(false);
  }

  if (inChatPanel || covered) return null;

  return (
    <div className="pointer-events-none absolute start-0 top-0 z-20 p-2.5 md:hidden">
      <Drawer.Root
        open={open}
        onOpenChange={handleOpenChange}
        swipeDirection="left"
      >
        <Drawer.Trigger
          render={
            <Button
              type="button"
              variant={chatMain === undefined ? "floating" : "ghost"}
              size="icon-touch"
              className="pointer-events-auto"
              aria-label={t`Open menu`}
              aria-describedby={unread ? statusId : undefined}
            />
          }
        >
          <span className="relative">
            <MenuIcon aria-hidden className="size-5" />
            {unread && (
              <span
                aria-hidden
                className="absolute -end-0.5 -top-0.5 size-2 rounded-full bg-primary ring-2 ring-background"
              />
            )}
          </span>
          <span id={statusId} hidden>
            <Trans>Unread messages</Trans>
          </span>
        </Drawer.Trigger>
        <Drawer.Portal>
          <Drawer.Backdrop className="fixed inset-0 z-50 min-h-dvh bg-overlay opacity-[calc(1-var(--drawer-swipe-progress))] transition-opacity duration-150 ease-out data-ending-style:opacity-0 data-starting-style:opacity-0 data-swiping:duration-0 motion-reduce:transition-none" />
          <Drawer.Viewport className="fixed inset-0 z-50 flex items-stretch justify-start">
            <Drawer.Popup
              finalFocus={() => {
                if (closeReason.current === "navigate") return false;
                if (closeReason.current === "wide") {
                  return visiblePageHeading() ?? true;
                }
                return true;
              }}
              className="flex h-full w-72 max-w-[calc(100vw-3rem)] [transform:translateX(var(--drawer-swipe-movement-x))] flex-col rounded-e-2xl border-e sidebar-surface shadow-lg transition-transform duration-150 ease-out outline-none data-ending-style:[transform:translateX(-100%)] data-starting-style:[transform:translateX(-100%)] data-swiping:select-none motion-reduce:transition-none"
            >
              <Drawer.Content className="flex min-h-0 flex-1 flex-col gap-4 p-2.5">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2.5 px-2">
                    <AppLogo decorative className="size-7 rounded-md" />
                    <Drawer.Title className="font-semibold">
                      <Trans>AI Assistant</Trans>
                    </Drawer.Title>
                  </div>
                  <Drawer.Close
                    render={
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon-touch"
                        aria-label={t`Close menu`}
                      />
                    }
                  >
                    <XIcon aria-hidden className="size-5" />
                  </Drawer.Close>
                </div>
                <SidebarNav onLinkClick={handleLinkClick} />
              </Drawer.Content>
            </Drawer.Popup>
          </Drawer.Viewport>
        </Drawer.Portal>
      </Drawer.Root>
    </div>
  );
}
