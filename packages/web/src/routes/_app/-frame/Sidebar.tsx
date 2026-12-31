import { Trans, useLingui } from "@lingui/react/macro";
import { Link } from "@tanstack/react-router";
import { cn } from "cn";
import {
  GlobeIcon,
  MessageSquareIcon,
  PanelLeftCloseIcon,
  PanelLeftOpenIcon,
} from "lucide-react";
import { type ReactElement, useCallback, useRef } from "react";

import { Button } from "@/components/ui/button";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";

import { useBrowserLink } from "../-browser/browserPanelState";
import { anyUnread, useNavigationState } from "../-chat/chatSession";
import { AppLogo } from "./AppLogo";
import { navItems } from "./navItems";
import { SidebarNav } from "./SidebarNav";
import { setSidebarCollapsed, useSidebarCollapsed } from "./sidebarState";

const RAIL_ITEM_CLASS =
  "relative flex h-9 w-full items-center justify-center rounded-md focus-ring outline-none hover:bg-muted data-[status=active]:bg-selected data-[status=active]:text-selected-foreground pointer-coarse:h-11";

export function Sidebar() {
  const { t } = useLingui();
  const collapsed = useSidebarCollapsed();
  const toggled = useRef(false);
  const toggleRef = useCallback((node: HTMLButtonElement | null) => {
    if (node === null || !toggled.current) return;
    toggled.current = false;
    node.focus();
  }, []);

  function toggle() {
    toggled.current = true;
    setSidebarCollapsed(!collapsed);
  }

  if (collapsed) {
    return (
      <aside className="hidden w-17 shrink-0 flex-col gap-3 border-e sidebar-surface p-3 md:flex">
        <RailTooltip label={t`Expand sidebar`}>
          <Button
            ref={toggleRef}
            type="button"
            variant="ghost"
            className="w-full pointer-coarse:h-11"
            aria-label={t`Expand sidebar`}
            onClick={toggle}
          >
            <PanelLeftOpenIcon
              aria-hidden
              className="size-5"
              strokeWidth={1.75}
            />
          </Button>
        </RailTooltip>
        <RailNav />
      </aside>
    );
  }

  return (
    <aside className="hidden w-68 shrink-0 flex-col gap-3 border-e sidebar-surface p-3 md:flex">
      <div className="flex items-center gap-2.5 ps-2">
        <AppLogo decorative className="size-7 rounded-md" />
        <span className="flex-1 font-semibold">
          <Trans>AI Assistant</Trans>
        </span>
        <Button
          ref={toggleRef}
          type="button"
          variant="ghost"
          size="icon-adaptive"
          aria-label={t`Collapse sidebar`}
          title={t`Collapse sidebar`}
          onClick={toggle}
        >
          <PanelLeftCloseIcon
            aria-hidden
            className="size-5"
            strokeWidth={1.75}
          />
        </Button>
      </div>
      <SidebarNav />
    </aside>
  );
}

function RailNav() {
  const { t, i18n } = useLingui();
  const unread = anyUnread(useNavigationState());
  const browser = useBrowserLink();
  return (
    <nav aria-label={t`Main`} className="flex min-h-0 flex-1 flex-col">
      <RailTooltip label={t`Main chat`}>
        <Link
          to="/"
          activeOptions={{ exact: true, includeSearch: false }}
          aria-label={unread ? t`Main chat, unread messages` : t`Main chat`}
          className={RAIL_ITEM_CLASS}
        >
          <MessageSquareIcon
            aria-hidden
            className="size-5"
            strokeWidth={1.75}
          />
          {unread && (
            <span
              aria-hidden
              className="absolute end-1.5 top-1.5 size-2 rounded-full bg-primary"
            />
          )}
        </Link>
      </RailTooltip>
      <RailTooltip label={browser.open ? t`Browser, open` : t`Browser`}>
        <Link
          {...browser.props}
          aria-label={browser.open ? t`Browser, open` : t`Browser`}
          className={cn(RAIL_ITEM_CLASS, browser.open && "bg-muted")}
        >
          <GlobeIcon aria-hidden className="size-5" strokeWidth={1.75} />
        </Link>
      </RailTooltip>
      <ul className="mt-auto border-t pt-2">
        {navItems.map((item) => {
          const label = i18n._(item.label);
          return (
            <li key={item.to}>
              <RailTooltip label={label}>
                <Link
                  to={item.to}
                  aria-label={label}
                  className={RAIL_ITEM_CLASS}
                >
                  <item.icon
                    aria-hidden
                    className="size-5"
                    strokeWidth={1.75}
                  />
                </Link>
              </RailTooltip>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}

function RailTooltip({
  label,
  children,
}: {
  label: string;
  children: ReactElement;
}) {
  return (
    <Tooltip>
      <TooltipTrigger render={children} />
      <TooltipContent side="right">{label}</TooltipContent>
    </Tooltip>
  );
}
