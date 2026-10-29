import { Trans, useLingui } from "@lingui/react/macro";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { PlusIcon } from "lucide-react";

import { buttonVariants } from "@/components/ui/button";

import { CHAT_SHEET_CLASS } from "./chatFrame";
import { threadsOptions } from "./chatView";
import { PanelHeader, PanelHeading } from "./PanelHeader";
import { ThreadList } from "./ThreadList";

export function ThreadsPanel() {
  const { t } = useLingui();
  const threads = useQuery(threadsOptions);
  return (
    <div className="flex min-w-0 flex-1 flex-col">
      <PanelHeader
        closeLabel={t`Close threads`}
        actions={
          <Link
            to="/threads/new"
            aria-label={t`New thread`}
            className={buttonVariants({
              variant: "ghost",
              size: "icon-touch",
              className: "shrink-0",
            })}
          >
            <PlusIcon aria-hidden className="size-5" />
          </Link>
        }
      >
        <PanelHeading>
          <Trans>Threads</Trans>
        </PanelHeading>
      </PanelHeader>
      <div className={CHAT_SHEET_CLASS}>
        <ThreadList threads={threads.data ?? []} />
      </div>
    </div>
  );
}
