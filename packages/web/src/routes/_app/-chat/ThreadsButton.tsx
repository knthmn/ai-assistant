import { useLingui } from "@lingui/react/macro";
import { Link, useMatch } from "@tanstack/react-router";
import { SpoolIcon } from "lucide-react";

import { buttonVariants } from "@/components/ui/button";
import type { ThreadSummaryDto } from "@/definitions/thread.defn";

import { UnreadDot } from "./ThreadTitle";

export function ThreadsButton({
  threads,
}: {
  threads: readonly ThreadSummaryDto[];
}) {
  const { t } = useLingui();
  const open =
    useMatch({ from: "/_app/_chat/threads/", shouldThrow: false }) !==
    undefined;
  const unread = threads.some(
    (thread) => thread.unread && thread.archivedAt === null,
  );
  return (
    <Link
      to={open ? "/" : "/threads"}
      aria-label={
        open
          ? t`Close threads`
          : unread
            ? t`Threads, unread messages`
            : t`Threads`
      }
      className={buttonVariants({
        variant: open ? "secondary" : "ghost",
        size: "icon-touch",
        className: "relative",
      })}
    >
      <SpoolIcon aria-hidden className="size-5" />
      {unread && (
        <span aria-hidden className="absolute end-2 top-2">
          <UnreadDot />
        </span>
      )}
    </Link>
  );
}
