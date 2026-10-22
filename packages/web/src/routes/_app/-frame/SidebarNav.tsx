import { Trans, useLingui } from "@lingui/react/macro";
import { Link } from "@tanstack/react-router";
import { GlobeIcon, MessageSquareIcon, SettingsIcon } from "lucide-react";
import type { MouseEvent } from "react";

import { buttonVariants } from "@/components/ui/button";

import { SignOutButton } from "./SignOutButton";

const linkClassName = buttonVariants({
  variant: "ghost",
  size: "lg",
  className:
    "h-11 w-full justify-start data-[status=active]:bg-muted data-[status=active]:font-semibold",
});

export function SidebarNav({
  onNavigate,
}: {
  onNavigate?: (event: MouseEvent<HTMLAnchorElement>) => void;
}) {
  const { t } = useLingui();

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-4">
      <nav aria-label={t`Main`} className="flex-1 overflow-y-auto">
        <ul className="flex flex-col gap-1">
          <li>
            <Link
              to="/"
              activeOptions={{ exact: true }}
              className={linkClassName}
              onClick={onNavigate}
            >
              <MessageSquareIcon aria-hidden />
              <Trans>Chat</Trans>
            </Link>
          </li>
          <li>
            <Link to="/browser" className={linkClassName} onClick={onNavigate}>
              <GlobeIcon aria-hidden />
              <Trans>Browser</Trans>
            </Link>
          </li>
          <li>
            <Link to="/settings" className={linkClassName} onClick={onNavigate}>
              <SettingsIcon aria-hidden />
              <Trans>Settings</Trans>
            </Link>
          </li>
        </ul>
      </nav>
      <SignOutButton />
    </div>
  );
}
