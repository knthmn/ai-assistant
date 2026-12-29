import { useLingui } from "@lingui/react";
import { Plural, Trans } from "@lingui/react/macro";
import { Link } from "@tanstack/react-router";
import { cn } from "cn";
import { SpoolIcon } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import type { ThreadSummaryDto } from "@/definitions/thread.defn";
import { formatRelative } from "@/lib/formatRelative";
import { useNow } from "@/lib/useNow";

import { ThreadMark, useWorkingThreads } from "./AgentLiveStatus";
import { ThreadTitle } from "./ThreadTitle";

export function ThreadCard({
  thread,
  className,
}: {
  thread: ThreadSummaryDto;
  className?: string | undefined;
}) {
  const { i18n } = useLingui();
  const working = useWorkingThreads().has(thread.id);
  const now = useNow();
  const last = thread.lastMessageAt;
  const ago =
    last === null
      ? undefined
      : formatRelative(
          last,
          Math.max(now, last.getTime() + 1),
          i18n.locale,
          "narrow",
        );

  return (
    <Link
      to="/threads/$threadId"
      params={{ threadId: thread.id }}
      data-thread-card={thread.id}
      className={cn(
        "flex max-w-full items-center gap-3 self-start rounded-lg border px-3 py-2.5 text-sm focus-ring outline-none hover:bg-muted",
        className,
      )}
    >
      <SpoolIcon
        aria-hidden
        className="size-5 shrink-0 text-muted-foreground"
      />
      <span className="flex min-w-0 flex-col gap-0.5">
        <span className="flex items-center gap-2 font-medium">
          <span className="truncate" title={thread.title || undefined}>
            <ThreadTitle title={thread.title} />
          </span>
          <ThreadMark working={working} unread={thread.unread} />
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
          {last !== null && (
            <time
              dateTime={last.toISOString()}
              title={new Intl.DateTimeFormat(i18n.locale, {
                dateStyle: "medium",
                timeStyle: "short",
              }).format(last)}
            >
              <Trans>, last {ago}</Trans>
            </time>
          )}
        </span>
      </span>
    </Link>
  );
}
