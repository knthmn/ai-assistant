import { useLingui } from "@lingui/react/macro";
import { Link } from "@tanstack/react-router";
import { ArrowLeftIcon, XIcon } from "lucide-react";
import type { ReactNode } from "react";

import { buttonVariants } from "@/components/ui/button";

import { SPLIT_CHAT_QUERY } from "../-frame/breakpoints";
import { AgentStatusPill } from "./AgentStatusPill";
import { CHAT_HEADER_CLASS } from "./chatFrame";
import { useStreamState } from "./streamContext";
import { UnreadDot } from "./ThreadTitle";
import { useMediaQuery } from "./useMediaQuery";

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
  actions,
  assistantOnly = false,
}: {
  assistantOnly?: boolean;
  closeLabel: string;
  children: ReactNode;
  actions?: ReactNode;
}) {
  const { t } = useLingui();
  const { mainUnread } = useStreamState();
  const split = useMediaQuery(SPLIT_CHAT_QUERY);
  const backUnread = mainUnread && !split;
  return (
    <header className={CHAT_HEADER_CLASS}>
      <Link
        to="/"
        aria-label={backUnread ? t`Back to chat, unread messages` : closeLabel}
        className={buttonVariants({
          variant: "ghost",
          size: "icon-touch",
          className: "relative shrink-0",
        })}
      >
        <ArrowLeftIcon aria-hidden className="size-5 split:hidden" />
        <XIcon aria-hidden className="hidden size-5 split:block" />
        {backUnread && (
          <span aria-hidden className="absolute end-2 top-2 split:hidden">
            <UnreadDot />
          </span>
        )}
      </Link>
      <div className="flex min-w-0 flex-1 items-center gap-1">{children}</div>
      <AgentStatusPill
        compact
        assistantOnly={assistantOnly}
        live={!split}
        className="shrink-0"
      />
      {actions}
    </header>
  );
}
