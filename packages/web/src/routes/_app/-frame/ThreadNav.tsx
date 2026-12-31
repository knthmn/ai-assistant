import { Trans, useLingui } from "@lingui/react/macro";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { cn } from "cn";
import { PlusIcon, SpoolIcon } from "lucide-react";

import { Button, buttonVariants } from "@/components/ui/button";
import type { ThreadSummaryDto } from "@/definitions/thread.defn";

import { ThreadMark, useWorkingThreads } from "../-chat/AgentLiveStatus";
import { useNavigationState } from "../-chat/chatSession";
import { threadsOptions } from "../-chat/chatView";
import { ThreadTitle } from "../-chat/ThreadTitle";
import { NAV_ROW_CLASS, type NavLinkClick } from "./navItems";

const SKELETON_WIDTHS = ["w-3/4", "w-1/2", "w-2/3"];

export function ThreadNav({
  onLinkClick,
  replace = false,
}: {
  onLinkClick?: NavLinkClick | undefined;
  replace?: boolean;
}) {
  const { t } = useLingui();
  const working = useWorkingThreads();
  const loaded = useQuery({ ...threadsOptions, enabled: false });
  const threads = useNavigationState()?.threads ?? loaded.data;
  const open = threads?.filter((thread) => thread.archivedAt === null) ?? [];
  const unread = open.filter((thread) => thread.unread);
  const others = open.filter((thread) => !thread.unread);

  function group(items: ThreadSummaryDto[]) {
    return (
      <ul>
        {items.map((thread) => (
          <li key={thread.id}>
            <Link
              to="/threads/$threadId"
              params={{ threadId: thread.id }}
              activeOptions={{ includeSearch: false }}
              replace={replace}
              title={thread.title || undefined}
              className={NAV_ROW_CLASS}
              onClick={onLinkClick}
            >
              <span
                className={cn(
                  "min-w-0 flex-1 truncate",
                  thread.unread && "font-semibold",
                )}
              >
                <ThreadTitle title={thread.title} />
              </span>
              <ThreadMark
                working={working.has(thread.id)}
                unread={thread.unread}
              />
            </Link>
          </li>
        ))}
      </ul>
    );
  }

  return (
    <section
      aria-label={t`Threads`}
      className="mt-4 flex min-h-0 flex-1 flex-col"
    >
      <div className="flex items-center justify-between ps-3">
        <h2 className="text-xs font-medium text-muted-foreground">
          <Trans>Threads</Trans>
        </h2>
        <Link
          to="/threads/new"
          replace={replace}
          aria-label={t`New thread`}
          title={t`New thread`}
          className={buttonVariants({
            variant: "ghost",
            size: "icon-adaptive",
          })}
          onClick={onLinkClick}
        >
          <PlusIcon aria-hidden className="size-5" />
        </Link>
      </div>
      <div className="-mx-1 min-h-0 flex-1 overflow-y-auto p-1">
        {threads === undefined && loaded.isError && !loaded.isFetching ? (
          <div
            role="alert"
            className="flex flex-col items-start gap-2 px-3 py-2"
          >
            <p className="text-sm">
              <Trans>Could not load the threads.</Trans>
            </p>
            <Button
              type="button"
              variant="outline"
              className="pointer-coarse:h-11"
              onClick={() => {
                void loaded.refetch();
              }}
            >
              <Trans>Try again</Trans>
            </Button>
          </div>
        ) : threads === undefined ? (
          <div role="status" aria-label={t`Loading threads…`}>
            {SKELETON_WIDTHS.map((width) => (
              <span
                key={width}
                className={cn("mx-3 my-4 block h-3 rounded-sm bg-muted", width)}
              />
            ))}
          </div>
        ) : open.length === 0 ? (
          <p className="px-3 py-2 text-sm text-muted-foreground">
            {threads.length === 0 ? (
              <Trans>No threads yet.</Trans>
            ) : (
              <Trans>No open threads.</Trans>
            )}
          </p>
        ) : (
          <>
            {unread.length > 0 && (
              <GroupHeading count={unread.length}>
                <Trans>New</Trans>
              </GroupHeading>
            )}
            {group(unread)}
            {unread.length > 0 && others.length > 0 && (
              <GroupHeading count={others.length}>
                <Trans>Others</Trans>
              </GroupHeading>
            )}
            {group(others)}
          </>
        )}
      </div>
      <Link
        to="/threads"
        replace={replace}
        activeOptions={{ exact: true, includeSearch: false }}
        className={cn(NAV_ROW_CLASS, "shrink-0 text-muted-foreground")}
        onClick={onLinkClick}
      >
        <SpoolIcon aria-hidden className="size-4" />
        <Trans>All threads</Trans>
      </Link>
    </section>
  );
}

function GroupHeading({
  count,
  children,
}: {
  count: number;
  children: React.ReactNode;
}) {
  return (
    <h3 className="flex justify-between px-3 pt-2 pb-1 text-xs text-muted-foreground">
      <span>{children}</span>
      <span className="tabular-nums">{count}</span>
    </h3>
  );
}
