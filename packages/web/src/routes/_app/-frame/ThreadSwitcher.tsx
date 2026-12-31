import { Plural, useLingui } from "@lingui/react/macro";
import { ChevronDownIcon } from "lucide-react";
import { type MouseEvent, type ReactNode, useRef, useState } from "react";

import { Popover, PopoverPopup, PopoverTrigger } from "@/components/ui/popover";

import { useMediaQuery } from "../-chat/useMediaQuery";
import { WIDE_SCREEN_QUERY } from "./breakpoints";
import { useReturnToMain } from "./mainChatReturn";
import { isPlainClick } from "./navItems";
import { MainChatLink } from "./SidebarNav";
import { useSidebarCollapsed } from "./sidebarState";
import { ThreadNav } from "./ThreadNav";
import { useThreadNavigation } from "./ThreadNavigation";

export function useTitleSwitchesThreads(inThread: boolean): boolean {
  const wide = useMediaQuery(WIDE_SCREEN_QUERY);
  const collapsed = useSidebarCollapsed();
  return wide ? collapsed : inThread;
}

export function ThreadSwitcher({ children }: { children: ReactNode }) {
  const { t } = useLingui();
  const [open, setOpen] = useState(false);
  const navigated = useRef(false);
  const popup = useRef<HTMLDivElement>(null);
  const returnToMain = useReturnToMain();
  const wide = useMediaQuery(WIDE_SCREEN_QUERY);
  const { active, current } = useThreadNavigation();
  const waiting =
    active.size - (current !== undefined && active.has(current) ? 1 : 0);

  function handleLinkClick(event: MouseEvent<HTMLAnchorElement>) {
    if (!isPlainClick(event)) return;
    navigated.current =
      event.currentTarget.getAttribute("aria-current") !== "page";
    setOpen(false);
  }

  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        navigated.current = false;
        setOpen(next);
      }}
    >
      <PopoverTrigger className="flex h-9 max-w-full min-w-0 items-center gap-1.5 rounded-md px-1.5 focus-ring outline-none hover:bg-muted focus-visible:ring-inset pointer-coarse:h-11">
        <span className="truncate">{children}</span>
        <ChevronDownIcon aria-hidden className="size-4 shrink-0" />
        {waiting > 0 && (
          <span className="shrink-0 rounded-full bg-primary px-1.5 text-xs/5 font-semibold text-primary-foreground tabular-nums">
            <span aria-hidden>{waiting}</span>
            <span className="sr-only">
              <Plural
                value={waiting}
                one="# other new or working thread"
                other="# other new or working threads"
              />
            </span>
          </span>
        )}
      </PopoverTrigger>
      <PopoverPopup
        ref={popup}
        align="start"
        initialFocus={() =>
          window.matchMedia("(pointer: coarse)").matches
            ? true
            : (popup.current?.querySelector<HTMLInputElement>(
                'input[type="search"]',
              ) ?? true)
        }
        aria-label={t`Switch thread`}
        finalFocus={() => !navigated.current}
        className="flex max-h-[75dvh] w-96 flex-col rounded-lg p-2 max-md:has-[[data-thread-input]]:[&>a]:hidden"
      >
        <MainChatLink
          onLinkClick={(event) => {
            handleLinkClick(event);
            if (!wide) returnToMain(event);
          }}
        />
        <ThreadNav
          onLinkClick={handleLinkClick}
          replace={!wide}
          replaceMedia={false}
        />
      </PopoverPopup>
    </Popover>
  );
}
