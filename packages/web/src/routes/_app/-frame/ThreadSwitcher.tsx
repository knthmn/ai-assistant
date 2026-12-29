import { Plural, useLingui } from "@lingui/react/macro";
import { useParams } from "@tanstack/react-router";
import { ChevronDownIcon } from "lucide-react";
import { type MouseEvent, type ReactNode, useRef, useState } from "react";

import { Popover, PopoverPopup, PopoverTrigger } from "@/components/ui/popover";

import { useNavigationState } from "../-chat/chatSession";
import { useMediaQuery } from "../-chat/useMediaQuery";
import { WIDE_SCREEN_QUERY } from "./breakpoints";
import { useReturnToMain } from "./mainChatReturn";
import { isPlainClick } from "./navItems";
import { MainChatLink } from "./SidebarNav";
import { useSidebarCollapsed } from "./sidebarState";
import { ThreadNav } from "./ThreadNav";

export function useTitleSwitchesThreads(inThread: boolean): boolean {
  const wide = useMediaQuery(WIDE_SCREEN_QUERY);
  const collapsed = useSidebarCollapsed();
  return wide ? collapsed : inThread;
}

export function ThreadSwitcher({ children }: { children: ReactNode }) {
  const { t } = useLingui();
  const [open, setOpen] = useState(false);
  const navigated = useRef(false);
  const returnToMain = useReturnToMain();
  const wide = useMediaQuery(WIDE_SCREEN_QUERY);
  const threadId = useParams({
    strict: false,
    select: (params) => params.threadId,
  });
  const unread = (useNavigationState()?.threads ?? []).filter(
    (thread) =>
      thread.unread && thread.archivedAt === null && thread.id !== threadId,
  ).length;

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
        {unread > 0 && (
          <span className="shrink-0 rounded-full bg-primary px-1.5 text-xs/5 font-semibold text-primary-foreground tabular-nums">
            <span aria-hidden>{unread}</span>
            <span className="sr-only">
              <Plural
                value={unread}
                one="# other unread thread"
                other="# other unread threads"
              />
            </span>
          </span>
        )}
      </PopoverTrigger>
      <PopoverPopup
        align="start"
        aria-label={t`Switch thread`}
        finalFocus={() => !navigated.current}
        className="flex max-h-[75dvh] w-96 flex-col rounded-lg p-2"
      >
        <MainChatLink
          onLinkClick={(event) => {
            handleLinkClick(event);
            if (!wide) returnToMain(event);
          }}
        />
        <ThreadNav onLinkClick={handleLinkClick} replace={!wide} />
      </PopoverPopup>
    </Popover>
  );
}
