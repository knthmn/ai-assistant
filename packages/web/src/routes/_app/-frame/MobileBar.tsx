import { Drawer } from "@base-ui/react/drawer";
import { Trans, useLingui } from "@lingui/react/macro";
import { MenuIcon, XIcon } from "lucide-react";
import { type MouseEvent, useEffect, useRef, useState } from "react";

import { Button } from "@/components/ui/button";

import { visiblePageHeading } from "./pageHeading";
import { SidebarNav } from "./SidebarNav";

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

export function MobileBar() {
  const [open, setOpen] = useState(false);
  const closeReason = useRef<CloseReason>(null);
  const { t } = useLingui();

  useEffect(() => {
    if (!open) return;
    const wide = window.matchMedia("(min-width: 48rem)");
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

  return (
    <header className="flex items-center gap-2 border-b px-2 py-1 md:hidden">
      <Drawer.Root
        open={open}
        onOpenChange={handleOpenChange}
        swipeDirection="left"
      >
        <Drawer.Trigger
          render={
            <Button
              type="button"
              variant="ghost"
              size="icon-lg"
              className="size-11"
              aria-label={t`Open menu`}
            />
          }
        >
          <MenuIcon aria-hidden />
        </Drawer.Trigger>
        <Drawer.Portal>
          <Drawer.Backdrop className="fixed inset-0 min-h-dvh bg-black/40 opacity-[calc(1-var(--drawer-swipe-progress))] transition-opacity duration-150 ease-out data-ending-style:opacity-0 data-starting-style:opacity-0 data-swiping:duration-0 motion-reduce:transition-none" />
          <Drawer.Viewport className="fixed inset-0 flex items-stretch justify-start">
            <Drawer.Popup
              finalFocus={() => {
                if (closeReason.current === "navigate") return false;
                if (closeReason.current === "wide") {
                  return visiblePageHeading() ?? true;
                }
                return true;
              }}
              className="flex h-full w-72 max-w-[calc(100vw-3rem)] [transform:translateX(var(--drawer-swipe-movement-x))] flex-col border-r bg-background text-foreground shadow-lg transition-transform duration-150 ease-out outline-none data-ending-style:[transform:translateX(-100%)] data-starting-style:[transform:translateX(-100%)] data-swiping:select-none motion-reduce:transition-none"
            >
              <Drawer.Content className="flex min-h-0 flex-1 flex-col gap-4 p-3">
                <div className="flex items-center justify-between gap-2">
                  <Drawer.Title className="px-2.5 font-semibold">
                    <Trans>AI Assistant</Trans>
                  </Drawer.Title>
                  <Drawer.Close
                    render={
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon-lg"
                        className="size-11"
                        aria-label={t`Close menu`}
                      />
                    }
                  >
                    <XIcon aria-hidden />
                  </Drawer.Close>
                </div>
                <SidebarNav
                  onNavigate={(event) => {
                    if (!isPlainClick(event)) return;
                    if (
                      event.currentTarget.getAttribute("aria-current") !==
                      "page"
                    ) {
                      closeReason.current = "navigate";
                    }
                    setOpen(false);
                  }}
                />
              </Drawer.Content>
            </Drawer.Popup>
          </Drawer.Viewport>
        </Drawer.Portal>
      </Drawer.Root>
      <p className="font-semibold">
        <Trans>AI Assistant</Trans>
      </p>
    </header>
  );
}
