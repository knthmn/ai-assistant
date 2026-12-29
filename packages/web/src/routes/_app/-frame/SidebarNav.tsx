import { Trans, useLingui } from "@lingui/react/macro";
import { Link } from "@tanstack/react-router";
import { cn } from "cn";
import { GlobeIcon, MessageSquareIcon } from "lucide-react";

import { useBrowserLink } from "../-browser/browserPanelState";
import { useNavigationState } from "../-chat/chatSession";
import { UnreadDot } from "../-chat/ThreadTitle";
import { NAV_ROW_CLASS, navItems, type NavLinkClick } from "./navItems";
import { ThreadNav } from "./ThreadNav";

const ROW_CLASS = cn(NAV_ROW_CLASS, "font-medium");

export function MainChatLink({
  onLinkClick,
}: {
  onLinkClick?: NavLinkClick | undefined;
}) {
  const unread = useNavigationState()?.mainUnread === true;
  return (
    <Link
      to="/"
      activeOptions={{ exact: true, includeSearch: false }}
      className={cn(ROW_CLASS, "shrink-0")}
      onClick={onLinkClick}
    >
      <MessageSquareIcon aria-hidden className="size-5" strokeWidth={1.75} />
      <span className="flex-1">
        <Trans>Main chat</Trans>
      </span>
      {unread && <UnreadDot />}
    </Link>
  );
}

export function SidebarNav({
  onLinkClick,
}: {
  onLinkClick?: NavLinkClick | undefined;
}) {
  const { t, i18n } = useLingui();
  const browser = useBrowserLink(onLinkClick);
  return (
    <nav aria-label={t`Main`} className="flex min-h-0 flex-1 flex-col">
      <MainChatLink onLinkClick={onLinkClick} />
      <Link {...browser.props} className={cn(ROW_CLASS, "shrink-0")}>
        <GlobeIcon aria-hidden className="size-5" strokeWidth={1.75} />
        <span className="flex-1">
          <Trans>Browser</Trans>
        </span>
        {browser.open && (
          <span className="text-xs font-normal text-muted-foreground">
            <Trans>Open</Trans>
          </span>
        )}
      </Link>
      <ThreadNav onLinkClick={onLinkClick} />
      <ul className="mt-2 shrink-0 border-t pt-2">
        {navItems.map((item) => (
          <li key={item.to}>
            <Link to={item.to} className={ROW_CLASS} onClick={onLinkClick}>
              <item.icon aria-hidden className="size-5" strokeWidth={1.75} />
              {i18n._(item.label)}
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}
