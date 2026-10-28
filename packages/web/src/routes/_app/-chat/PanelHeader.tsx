import { useLingui } from "@lingui/react/macro";
import { Link } from "@tanstack/react-router";
import { ArrowLeftIcon, XIcon } from "lucide-react";
import type { ReactNode } from "react";

import { buttonVariants } from "@/components/ui/button";

import { CHAT_HEADER_CLASS } from "./chatFrame";
import { useMainUnread } from "./chatSession";
import { UnreadDot } from "./ThreadTitle";

export function PanelHeading({
  title,
  children,
}: {
  title?: string | undefined;
  children: ReactNode;
}) {
  return (
    <h2
      tabIndex={-1}
      data-panel-heading=""
      title={title}
      className="min-w-0 truncate px-1 font-semibold outline-none"
    >
      {children}
    </h2>
  );
}

export function PanelHeader({
  closeLabel,
  children,
}: {
  closeLabel: string;
  children: ReactNode;
}) {
  const { t } = useLingui();
  const mainUnread = useMainUnread();
  return (
    <header className={CHAT_HEADER_CLASS}>
      <Link
        to="/"
        aria-label={mainUnread ? t`Back to chat, unread messages` : closeLabel}
        className={buttonVariants({
          variant: "ghost",
          size: "icon-touch",
          className: "relative shrink-0",
        })}
      >
        <ArrowLeftIcon aria-hidden className="size-5 md:hidden" />
        <XIcon aria-hidden className="hidden size-5 md:block" />
        {mainUnread && (
          <span aria-hidden className="absolute end-2 top-2 md:hidden">
            <UnreadDot />
          </span>
        )}
      </Link>
      {children}
    </header>
  );
}
