import { Plural, Trans, useLingui } from "@lingui/react/macro";
import { Link } from "@tanstack/react-router";
import { cn } from "cn";
import {
  ArchiveIcon,
  ArrowLeftIcon,
  PlusIcon,
  SearchIcon,
  XIcon,
} from "lucide-react";
import {
  type KeyboardEvent,
  type RefObject,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";

import { Button, buttonVariants } from "@/components/ui/button";
import { textLinkClass } from "@/components/ui/text-link";
import type { ThreadSummaryDto } from "@/definitions/thread.defn";

import { useCompositionGuard } from "../-chat/useCompositionGuard";
import { WIDE_SCREEN_QUERY } from "./breakpoints";
import { NAV_ROW_CLASS, type NavLinkClick } from "./navItems";
import { threadLabels } from "./threadLabels";
import { useThreadNavigation } from "./ThreadNavigation";
import { ThreadNavRow } from "./ThreadNavRow";

const SKELETON_WIDTHS = ["w-3/4", "w-1/2", "w-4/5", "w-3/5", "w-2/3", "w-2/5"];
const HIDE_WHILE_TYPING =
  "max-md:group-has-[[data-thread-input]]/threads:hidden";

type Props = {
  onLinkClick?: NavLinkClick | undefined;
  replace?: boolean;
  replaceMedia?: boolean;
};

export function ThreadNav({
  onLinkClick,
  replace = false,
  replaceMedia = replace,
}: Props) {
  const { t } = useLingui();
  const { threads, failed, refetch } = useThreadNavigation();
  const create = useRef<HTMLAnchorElement>(null);
  return (
    <section
      aria-label={t`Threads`}
      className="group/threads mt-4 flex min-h-0 flex-1 flex-col max-md:has-[[data-thread-input]]:mt-0"
    >
      <div
        className={cn(
          "flex items-center justify-between ps-3",
          HIDE_WHILE_TYPING,
        )}
      >
        <h2 className="text-xs font-medium text-muted-foreground">
          <Trans>Threads</Trans>
        </h2>
        <Link
          ref={create}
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
      {threads !== undefined ? (
        <ThreadRows
          threads={threads}
          create={create}
          replaceMedia={replaceMedia}
          replace={replace}
          onLinkClick={onLinkClick}
        />
      ) : failed ? (
        <div role="alert" className="flex flex-col items-start gap-2 px-3 py-2">
          <p className="text-sm">
            <Trans>Could not load the threads.</Trans>
          </p>
          <Button
            type="button"
            variant="outline"
            className="bg-transparent pointer-coarse:h-11"
            onClick={() => {
              void refetch();
            }}
          >
            <Trans>Try again</Trans>
          </Button>
        </div>
      ) : (
        <div
          role="status"
          aria-label={t`Loading threads…`}
          className="overflow-hidden pt-2"
        >
          {SKELETON_WIDTHS.map((width) => (
            <span
              key={width}
              className={cn("mx-3 my-4 block h-3 rounded-sm bg-muted", width)}
            />
          ))}
        </div>
      )}
    </section>
  );
}

function ThreadRows({
  threads,
  create,
  replace,
  replaceMedia,
  onLinkClick,
}: Required<Props> & {
  threads: readonly ThreadSummaryDto[];
  create: RefObject<HTMLAnchorElement | null>;
}) {
  const { t, i18n } = useLingui();
  const { current, working, active, first, others, archived } =
    useThreadNavigation();
  const label = useMemo(() => threadLabels(threads, i18n), [threads, i18n]);
  const [query, setQuery] = useState("");
  const [inArchive, setInArchive] = useState(false);
  const [stop, setStop] = useState<string>();
  const [editing, setEditing] = useState<string>();
  const search = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const toggle = useRef<HTMLButtonElement>(null);
  const term = query.trim();
  const needle = term.toLocaleLowerCase(i18n.locale);
  const matches = (title: string) =>
    (title || t`Unnamed thread`)
      .toLocaleLowerCase(i18n.locale)
      .includes(needle);
  const hit = (thread: ThreadSummaryDto) =>
    editing === thread.id || matches(thread.title);
  const top = first.filter(hit);
  const archivedHits = term === "" ? [] : archived.filter(hit);
  const groups = (
    inArchive
      ? [{ name: "", items: archived.filter(hit) }]
      : [
          {
            name: t`New or working`,
            items: top,
            count: top.filter(({ id }) => active.has(id)).length,
          },
          {
            name: top.length > 0 || archivedHits.length > 0 ? t`Others` : "",
            items: others.filter(hit),
          },
          { name: t`Archived`, items: archivedHits },
        ]
  ).filter(({ items }) => items.length > 0);
  const rows = groups.flatMap(({ items }) => items);
  const tabStop =
    rows.find(({ id }) => id === stop)?.id ??
    rows.find(({ id }) => id === current)?.id ??
    rows[0]?.id;
  const showSearch =
    (inArchive ? archived : threads).length > 10 || query !== "";
  const showToggle = inArchive || archived.length > 0;

  useLayoutEffect(() => {
    list.current
      ?.querySelector('[aria-current="page"]')
      ?.scrollIntoView({ block: "nearest" });
  }, [current]);

  function updateQuery(next: string) {
    setQuery(next);
    setStop(undefined);
    if (list.current !== null) list.current.scrollTop = 0;
  }

  function focusRow(thread: ThreadSummaryDto | undefined) {
    if (thread === undefined) return;
    list.current
      ?.querySelector<HTMLElement>(`[data-thread-id="${thread.id}"]`)
      ?.focus();
  }

  function move(event: KeyboardEvent<HTMLElement>, index: number) {
    const to =
      event.key === "ArrowDown"
        ? index + 1
        : event.key === "ArrowUp"
          ? index - 1
          : event.key === "Home"
            ? 0
            : event.key === "End"
              ? rows.length - 1
              : undefined;
    if (to === undefined) return;
    event.preventDefault();
    if (to === -1) search.current?.focus();
    else focusRow(rows[to]);
  }

  const archiveButton = showToggle && (
    <button
      type="button"
      ref={toggle}
      className={cn(
        NAV_ROW_CLASS,
        "shrink-0",
        HIDE_WHILE_TYPING,
        !inArchive && "text-muted-foreground",
      )}
      onClick={() => {
        setInArchive((previous) => !previous);
        updateQuery("");
        requestAnimationFrame(() => {
          toggle.current?.focus();
        });
      }}
    >
      {inArchive ? (
        <ArrowLeftIcon aria-hidden className="size-4" />
      ) : (
        <ArchiveIcon aria-hidden className="size-4" />
      )}
      <span className="flex-1 text-start">
        <Trans>Archived threads</Trans>
      </span>{" "}
      {inArchive ? (
        <span className="sr-only">
          <Trans>Back to open threads</Trans>
        </span>
      ) : (
        <span className="text-xs tabular-nums">{archived.length}</span>
      )}
    </button>
  );

  return (
    <>
      {inArchive && archiveButton}
      {showSearch && (
        <ThreadSearch
          search={search}
          query={query}
          updateQuery={updateQuery}
          onClose={() => {
            requestAnimationFrame(() => create.current?.focus());
          }}
          onDown={() => {
            focusRow(rows[0]);
          }}
        />
      )}
      <span role="status" className="sr-only">
        {term !== "" && (
          <Plural
            value={rows.length}
            one="# thread found"
            other="# threads found"
          />
        )}
      </span>
      {rows.length === 0 && (
        <div className="min-h-0 flex-1 overflow-auto p-3 text-sm text-muted-foreground">
          {term !== "" ? (
            <>
              <p className="wrap-anywhere">
                <Trans>No thread title contains “{term}”.</Trans>
              </p>
              <p className="mt-2">
                <Trans>
                  To search messages, open a chat and use its search.
                </Trans>
              </p>
            </>
          ) : inArchive ? (
            <Trans>No archived threads.</Trans>
          ) : (
            <>
              <p>
                {threads.length === 0 ? (
                  <Trans>No threads yet.</Trans>
                ) : (
                  <Trans>No open threads.</Trans>
                )}
              </p>
              <Link
                to="/threads/new"
                replace={replace}
                onClick={onLinkClick}
                className={cn(
                  textLinkClass,
                  "mt-1 min-h-9 pointer-coarse:min-h-11",
                )}
              >
                <Trans>Start a thread</Trans>
              </Link>
            </>
          )}
        </div>
      )}
      <ul
        ref={list}
        className="-mx-1 min-h-0 flex-1 overflow-y-auto px-1 pb-2 empty:hidden"
      >
        {rows.map((thread, index) => {
          const group = groups.find(({ items }) => items[0] === thread);
          return (
            <li key={thread.id}>
              {group !== undefined && group.name !== "" && (
                <h3
                  className={cn(
                    "flex justify-between px-3 pb-1 text-xs text-muted-foreground",
                    index === 0 ? "pt-2" : "pt-3",
                  )}
                >
                  <span>{group.name}</span>{" "}
                  <span className="tabular-nums">
                    {group.count ?? group.items.length}
                  </span>
                </h3>
              )}
              <ThreadNavRow
                thread={thread}
                label={label(thread)}
                working={working.has(thread.id)}
                tabIndex={tabStop === thread.id ? 0 : -1}
                editing={editing === thread.id}
                replaceMedia={replaceMedia}
                replace={replace}
                onLinkClick={onLinkClick}
                onFocus={() => {
                  setStop(thread.id);
                }}
                onKeyDown={(event) => {
                  move(event, index);
                }}
                onRename={() => {
                  setEditing(thread.id);
                }}
                onDone={(title) => {
                  if (!matches(title)) {
                    updateQuery("");
                    setInArchive(thread.archivedAt !== null);
                  }
                  setEditing((id) => (id === thread.id ? undefined : id));
                }}
                onArchiveChange={() => {
                  const next = rows[index + 1] ?? rows[index - 1];
                  if (next !== undefined) focusRow(next);
                  else
                    requestAnimationFrame(() => {
                      (
                        toggle.current ??
                        search.current ??
                        create.current
                      )?.focus();
                    });
                }}
              />
            </li>
          );
        })}
      </ul>
      {!inArchive && archiveButton}
    </>
  );
}

function ThreadSearch({
  search,
  query,
  updateQuery,
  onDown,
  onClose,
}: {
  search: RefObject<HTMLInputElement | null>;
  query: string;
  updateQuery: (next: string) => void;
  onDown: () => void;
  onClose: () => void;
}) {
  const { t } = useLingui();
  const [finding, setFinding] = useState(false);
  const composition = useCompositionGuard();
  function clear() {
    updateQuery("");
    if (finding) {
      setFinding(false);
      onClose();
    } else search.current?.focus();
  }

  return (
    <div
      data-thread-input={finding || undefined}
      className="mb-1 flex h-9 shrink-0 items-center gap-2 rounded-md border border-input ps-3 text-sm focus-within:border-ring focus-within:ring-3 focus-within:ring-ring/50 pointer-coarse:h-11"
    >
      <SearchIcon
        aria-hidden
        className="size-4 shrink-0 text-muted-foreground"
      />
      <input
        ref={search}
        type="search"
        aria-label={t`Find a thread by title`}
        placeholder={t`Find by title`}
        className="min-w-0 flex-1 bg-transparent text-base outline-none placeholder:text-muted-foreground md:text-sm [&::-webkit-search-cancel-button]:hidden"
        value={query}
        onFocus={() => {
          if (!window.matchMedia(WIDE_SCREEN_QUERY).matches) setFinding(true);
        }}
        onChange={(event) => {
          updateQuery(event.target.value);
        }}
        onKeyDown={(event) => {
          if (composition.isComposing(event)) return;
          if (event.key === "Escape" && (query !== "" || finding)) {
            event.stopPropagation();
            event.preventDefault();
            clear();
          } else if (event.key === "ArrowDown") {
            event.preventDefault();
            onDown();
          }
        }}
        {...composition.handlers}
      />
      {(query !== "" || finding) && (
        <Button
          type="button"
          variant="ghost"
          size="icon-adaptive"
          aria-label={finding ? t`Close title search` : t`Clear title search`}
          onClick={clear}
        >
          <XIcon aria-hidden />
        </Button>
      )}
    </div>
  );
}
