import { useLingui } from "@lingui/react";
import { Plural, Trans } from "@lingui/react/macro";
import { Link } from "@tanstack/react-router";
import { cn } from "cn";
import { SpoolIcon } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import type { ThreadSummaryDto } from "@/definitions/thread.defn";

import { useThreadAgents, WorkingIcon } from "./AgentLiveStatus";
import { ThreadTitle, UnreadDot } from "./ThreadTitle";

export function ThreadCard({
  thread,
  className,
}: {
  thread: ThreadSummaryDto;
  className?: string | undefined;
}) {
  const { i18n } = useLingui();
  const working = useThreadAgents(thread.id).length;
  const time =
    thread.lastMessageAt === null
      ? undefined
      : new Intl.DateTimeFormat(i18n.locale, {
          dateStyle: "medium",
          timeStyle: "short",
        }).format(thread.lastMessageAt);

  return (
    <Link
      to="/threads/$threadId"
      params={{ threadId: thread.id }}
      data-thread-card={thread.id}
      className={cn(
        "flex items-center gap-3 self-start rounded-xl border bg-card px-4 py-3 text-sm focus-ring outline-none hover:bg-muted",
        className,
      )}
    >
      <SpoolIcon aria-hidden className="size-5 text-muted-foreground" />
      <span className="flex min-w-0 flex-col gap-0.5">
        <span className="flex items-center gap-2 font-medium">
          <span className="truncate" title={thread.title || undefined}>
            <ThreadTitle title={thread.title} />
          </span>
          {thread.unread && <UnreadDot />}
          {working > 0 && (
            <>
              <WorkingIcon />
              <span className="sr-only">
                <Plural
                  value={working}
                  one="# agent working"
                  other="# agents working"
                />
              </span>
            </>
          )}
          {thread.archivedAt !== null && (
            <Badge variant="muted">
              <Trans>Archived</Trans>
            </Badge>
          )}
        </span>
        <span className="text-xs text-muted-foreground">
          <Plural
            value={thread.messageCount}
            one="# message"
            other="# messages"
          />
          {time !== undefined && (
            <>
              {" · "}
              <Trans>last {time}</Trans>
            </>
          )}
        </span>
      </span>
    </Link>
  );
}
