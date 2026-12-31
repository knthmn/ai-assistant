import { useLingui } from "@lingui/react/macro";
import { Link } from "@tanstack/react-router";
import { cn } from "cn";
import { type KeyboardEventHandler, useCallback, useRef } from "react";

import type { ThreadSummaryDto } from "@/definitions/thread.defn";

import { ThreadMark } from "../-chat/AgentLiveStatus";
import { ThreadActions } from "../-chat/ThreadActions";
import type { NavLinkClick } from "./navItems";
import { ThreadRename } from "./ThreadRename";

export function ThreadNavRow({
  thread,
  label,
  working,
  editing,
  tabIndex,
  replace,
  replaceMedia,
  onLinkClick,
  onFocus,
  onKeyDown,
  onRename,
  onDone,
  onArchiveChange,
}: {
  thread: ThreadSummaryDto;
  label: { title: string; short: string; started?: string };
  working: boolean;
  editing: boolean;
  tabIndex: number;
  replace: boolean;
  replaceMedia: boolean;
  onLinkClick: NavLinkClick | undefined;
  onFocus: () => void;
  onKeyDown: KeyboardEventHandler<HTMLAnchorElement>;
  onRename: () => void;
  onDone: (title: string) => void;
  onArchiveChange: () => void;
}) {
  const { t } = useLingui();
  const { title, short, started } = label;
  const full = started === undefined ? title : t`${title}, ${started}`;
  const titleText = useRef<HTMLSpanElement>(null);
  const restore = useRef(false);
  const triggerRef = useCallback((button: HTMLButtonElement | null) => {
    if (button !== null && restore.current) {
      restore.current = false;
      button.focus();
    }
  }, []);

  if (editing)
    return (
      <ThreadRename
        thread={thread}
        onDone={(focus, value) => {
          restore.current = focus;
          onDone(value);
        }}
      />
    );

  return (
    <div className="group/row flex min-h-9 items-center rounded-md hover:bg-muted has-data-popup-open:bg-muted has-data-[status=active]:bg-selected has-data-[status=active]:font-semibold has-data-[status=active]:text-selected-foreground pointer-coarse:min-h-11">
      <Link
        data-thread-id={thread.id}
        to="/threads/$threadId"
        params={{ threadId: thread.id }}
        activeOptions={{ includeSearch: false }}
        replace={replace}
        title={full}
        onClick={onLinkClick}
        tabIndex={tabIndex}
        onFocus={onFocus}
        onKeyDown={onKeyDown}
        className="flex min-w-0 flex-1 items-center gap-2 self-stretch rounded-md py-1.5 ps-3 text-sm focus-ring outline-none"
      >
        <span className="relative min-w-0 flex-1">
          {short !== title && <span className="sr-only">{title}</span>}
          <span
            ref={titleText}
            aria-hidden={short !== title || undefined}
            className={cn(
              "line-clamp-2 wrap-anywhere",
              thread.unread && "font-semibold",
              started !== undefined && "italic",
            )}
          >
            {short}
          </span>{" "}
          {started !== undefined && (
            <span className="block text-xs font-normal text-muted-foreground">
              {started}
            </span>
          )}
        </span>{" "}
        <ThreadMark working={working} unread={thread.unread} />
      </Link>
      <ThreadActions
        thread={thread}
        triggerRef={triggerRef}
        onRename={onRename}
        onArchiveChange={onArchiveChange}
        row={{
          label: t`Actions for ${full}`,
          showTitle: () => {
            const text = titleText.current;
            return (
              short !== title ||
              title.length > 40 ||
              (text !== null && text.scrollHeight > text.clientHeight)
            );
          },
          replaceMedia,
          tabIndex,
          onFocus,
          onLinkClick,
        }}
      />
    </div>
  );
}
