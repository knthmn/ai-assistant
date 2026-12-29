import { Trans, useLingui } from "@lingui/react/macro";
import { Link } from "@tanstack/react-router";
import { cn } from "cn";
import { ChevronRightIcon } from "lucide-react";
import { useRef, useState } from "react";

import { EmptyState } from "@/components/layout/status";
import { Button } from "@/components/ui/button";
import { textLinkClass } from "@/components/ui/text-link";
import type { ThreadSummaryDto } from "@/definitions/thread.defn";

import { ThreadMark, useWorkingThreads } from "./AgentLiveStatus";
import { ThreadActions } from "./ThreadActions";
import { ThreadTitle } from "./ThreadTitle";

const SECTION_CLASS =
  "flex h-8 items-center gap-1 px-3 text-xs font-medium text-muted-foreground";
const ITEM_CLASS =
  "flex h-10 min-w-0 flex-1 items-center gap-2 rounded-lg px-3 text-sm focus-ring outline-none hover:bg-muted";

export function ThreadList({
  threads,
}: {
  threads: readonly ThreadSummaryDto[];
}) {
  const { t } = useLingui();
  const working = useWorkingThreads();
  const [showArchived, setShowArchived] = useState(false);
  const open = threads.filter((thread) => thread.archivedAt === null);
  const archived = threads.filter((thread) => thread.archivedAt !== null);
  const archivedCount = archived.length;
  const openCount = open.length;
  const navRef = useRef<HTMLElement>(null);
  const toggleRef = useRef<HTMLButtonElement>(null);

  function restoreFocus() {
    requestAnimationFrame(() => {
      (toggleRef.current ?? navRef.current)?.focus();
    });
  }

  function item(thread: ThreadSummaryDto) {
    return (
      <li key={thread.id} className="group flex items-center gap-1">
        <Link
          to="/threads/$threadId"
          params={{ threadId: thread.id }}
          className={ITEM_CLASS}
        >
          <span className="truncate" title={thread.title || undefined}>
            <ThreadTitle title={thread.title} />
          </span>
          <ThreadMark working={working.has(thread.id)} unread={thread.unread} />
        </Link>
        <ThreadActions thread={thread} onArchiveChange={restoreFocus} />
      </li>
    );
  }

  return (
    <nav
      ref={navRef}
      tabIndex={-1}
      aria-label={t`Threads`}
      className="flex min-h-0 min-w-0 flex-1 flex-col outline-none"
    >
      <div className="min-h-0 flex-1 overflow-y-auto px-1 py-4 md:px-3">
        <div className="mx-auto max-w-4xl">
          {open.length === 0 ? (
            <EmptyState
              action={
                <Link to="/threads/new" className={textLinkClass}>
                  <Trans>Start a thread</Trans>
                </Link>
              }
            >
              {archived.length > 0 ? (
                <Trans>No open threads.</Trans>
              ) : (
                <Trans>
                  No threads yet. Start one here, or ask the assistant to start
                  one.
                </Trans>
              )}
            </EmptyState>
          ) : (
            <div className="flex flex-col gap-1">
              <h3 className={SECTION_CLASS}>
                <Trans>Threads ({openCount})</Trans>
              </h3>
              <ul className="flex flex-col gap-1">{open.map(item)}</ul>
            </div>
          )}
          {archived.length > 0 && (
            <div className="mt-3 flex flex-col gap-1">
              <Button
                ref={toggleRef}
                type="button"
                variant="section"
                size="sm"
                aria-expanded={showArchived}
                className="justify-start px-3"
                onClick={() => {
                  setShowArchived((current) => !current);
                }}
              >
                <Trans>Archived ({archivedCount})</Trans>
                <ChevronRightIcon
                  aria-hidden
                  className={cn(
                    "size-3.5 transition-transform motion-reduce:transition-none",
                    showArchived && "rotate-90",
                  )}
                />
              </Button>
              {showArchived && (
                <ul className="flex flex-col gap-1">{archived.map(item)}</ul>
              )}
            </div>
          )}
        </div>
      </div>
    </nav>
  );
}
