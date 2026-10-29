import { Drawer } from "@base-ui/react/drawer";
import { Trans, useLingui } from "@lingui/react/macro";
import { Link, useLocation, useMatch } from "@tanstack/react-router";
import { MenuIcon, XIcon } from "lucide-react";
import { type MouseEvent, useEffect, useId, useRef, useState } from "react";

import { Button } from "@/components/ui/button";
import type { ChatSummaryDto } from "@/definitions/message.defn";

import { AppLogo } from "./AppLogo";
import { WIDE_SCREEN_QUERY } from "./breakpoints";
import { ChatNavIndicator, ChatNavUnreadText } from "./ChatNavIndicator";
import { extraActiveProps, navItems } from "./navItems";
import { visiblePageHeading } from "./pageHeading";

type CloseReason = "navigate" | "wide" | null;

function isPlainClick(event: MouseEvent) {
  return (
    event.button === 0 &&
    !event.metaKey &&
    !event.ctrlKey &&
    !event.shiftKey &&
    !event.altKey
  );
}

export function MobileBar({
  chatSummary,
}: {
  chatSummary: ChatSummaryDto | undefined;
}) {
  const [open, setOpen] = useState(false);
  const statusId = useId();
  const closeReason = useRef<CloseReason>(null);
  const { t, i18n } = useLingui();
  const pathname = useLocation({ select: (location) => location.pathname });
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

  if (inChatPanel) return null;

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
              aria-describedby={
                chatSummary === undefined ? undefined : statusId
              }
            />
          }
        >
          <span className="relative">
            <MenuIcon aria-hidden className="size-5" />
            <ChatNavIndicator summary={chatSummary} />
          </span>
          <span id={statusId} hidden>
            <ChatNavUnreadText summary={chatSummary} />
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
              className="flex h-full w-72 max-w-[calc(100vw-3rem)] [transform:translateX(var(--drawer-swipe-movement-x))] flex-col rounded-e-2xl bg-sidebar text-sidebar-foreground shadow-lg transition-transform duration-150 ease-out outline-none data-ending-style:[transform:translateX(-100%)] data-starting-style:[transform:translateX(-100%)] data-swiping:select-none motion-reduce:transition-none"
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
                        className="hover:bg-sidebar-accent"
                        aria-label={t`Close menu`}
                      />
                    }
                  >
                    <XIcon aria-hidden className="size-5" />
                  </Drawer.Close>
                </div>
                <nav
                  aria-label={t`Main`}
                  className="min-h-0 flex-1 overflow-y-auto"
                >
                  <ul className="flex flex-col gap-1">
                    {navItems.map((item) => (
                      <li key={item.to}>
                        <Link
                          to={item.to}
                          activeOptions={{ exact: item.exact }}
                          inactiveProps={extraActiveProps(item, pathname)}
                          className="flex h-11 items-center gap-3 rounded-lg px-3 text-base font-medium focus-ring transition-[background-color,box-shadow] duration-100 outline-none hover:bg-sidebar-accent data-[status=active]:bg-card data-[status=active]:font-semibold data-[status=active]:shadow-sm"
                          onClick={(event) => {
                            if (!isPlainClick(event)) return;
                            if (
                              event.currentTarget.getAttribute(
                                "aria-current",
                              ) !== "page"
                            ) {
                              closeReason.current = "navigate";
                            }
                            setOpen(false);
                          }}
                        >
                          <span className="relative">
                            <item.icon
                              aria-hidden
                              className="size-5"
                              strokeWidth={1.75}
                            />
                            {item.to === "/" && (
                              <ChatNavIndicator summary={chatSummary} />
                            )}
                          </span>
                          {i18n._(item.label)}
                          {item.to === "/" && (
                            <ChatNavUnreadText summary={chatSummary} />
                          )}
                        </Link>
                      </li>
                    ))}
                  </ul>
                </nav>
              </Drawer.Content>
            </Drawer.Popup>
          </Drawer.Viewport>
        </Drawer.Portal>
      </Drawer.Root>
    </div>
  );
}
