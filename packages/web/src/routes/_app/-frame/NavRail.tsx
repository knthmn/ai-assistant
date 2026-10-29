import { useLingui } from "@lingui/react/macro";
import { Link, useLocation } from "@tanstack/react-router";

import type { ChatSummaryDto } from "@/definitions/message.defn";

import { AppLogo } from "./AppLogo";
import { ChatNavIndicator, ChatNavUnreadText } from "./ChatNavIndicator";
import { extraActiveProps, navItems } from "./navItems";

export function NavRail({
  chatSummary,
}: {
  chatSummary: ChatSummaryDto | undefined;
}) {
  const { t, i18n } = useLingui();
  const pathname = useLocation({ select: (location) => location.pathname });

  return (
    <aside className="hidden w-20 shrink-0 flex-col items-center gap-6 py-4 md:flex">
      <AppLogo className="size-9" />
      <nav aria-label={t`Main`}>
        <ul className="flex flex-col gap-2">
          {navItems.map((item) => (
            <li key={item.to}>
              <Link
                to={item.to}
                activeOptions={{ exact: item.exact }}
                inactiveProps={extraActiveProps(item, pathname)}
                className="group flex w-16 flex-col items-center gap-1 py-1 text-xs font-medium text-muted-foreground outline-none hover:text-foreground data-[status=active]:font-semibold data-[status=active]:text-foreground"
              >
                <span className="flex h-8 w-12 items-center justify-center rounded-lg transition-[background-color,box-shadow] duration-100 group-hover:bg-sidebar-accent group-focus-visible:ring-3 group-focus-visible:ring-ring/50 group-data-[status=active]:bg-card group-data-[status=active]:shadow-sm">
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
                </span>
                {i18n._(item.label)}
                {item.to === "/" && <ChatNavUnreadText summary={chatSummary} />}
              </Link>
            </li>
          ))}
        </ul>
      </nav>
    </aside>
  );
}
