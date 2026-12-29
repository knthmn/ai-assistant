import { useLingui } from "@lingui/react/macro";
import { Link } from "@tanstack/react-router";
import { cn } from "cn";
import { ArrowLeftIcon, XIcon } from "lucide-react";
import type { ReactNode } from "react";

import { buttonVariants } from "@/components/ui/button";

import { useReturnToMain } from "../-frame/mainChatReturn";
import { AgentStatusPill } from "./AgentStatusPill";
import { CHAT_HEADER_CLASS } from "./chatFrame";
import { useStreamState } from "./streamContext";
import { UnreadDot } from "./ThreadTitle";
import { useSplitChat } from "./useSplitChat";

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
  phoneOnlyClose = false,
}: {
  closeLabel: string;
  phoneOnlyClose?: boolean;
  children: ReactNode;
  actions?: ReactNode;
}) {
  const { t } = useLingui();
  const { mainUnread } = useStreamState();
  const split = useSplitChat();
  const returnToMain = useReturnToMain();
  const backUnread = mainUnread && !split;
  return (
    <header className={CHAT_HEADER_CLASS}>
      <Link
        to="/"
        onClick={returnToMain}
        aria-label={backUnread ? t`Back to chat, unread messages` : closeLabel}
        className={buttonVariants({
          variant: "ghost",
          size: "icon-touch",
          className: cn(
            "relative shrink-0",
            phoneOnlyClose && !split && "md:hidden",
          ),
        })}
      >
        {split ? (
          <XIcon aria-hidden className="size-5" />
        ) : (
          <ArrowLeftIcon aria-hidden className="size-5" />
        )}
        {backUnread && (
          <span aria-hidden className="absolute end-2 top-2">
            <UnreadDot />
          </span>
        )}
      </Link>
      <div className="flex min-w-0 flex-1 items-center gap-1">{children}</div>
      <AgentStatusPill compact live={!split} className="shrink-0" />
      {actions}
    </header>
  );
}
