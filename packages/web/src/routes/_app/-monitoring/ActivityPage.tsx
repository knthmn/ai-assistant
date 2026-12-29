import type { I18n } from "@lingui/core";
import { msg } from "@lingui/core/macro";
import { useLingui as useLinguiCore } from "@lingui/react";
import { Plural, Trans, useLingui } from "@lingui/react/macro";
import { useQuery } from "@tanstack/react-query";
import { useRouter } from "@tanstack/react-router";
import { cn } from "cn";
import { SearchIcon, XIcon } from "lucide-react";
import {
  type ReactNode,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from "react";

import { UpdateNotice } from "@/components/layout/notice";
import { Button } from "@/components/ui/button";
import { FieldError } from "@/components/ui/field";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  ACTIVITY_SEARCH_MAX_LENGTH,
  type ActivityDto,
  type ActivityLevel,
  type ActivityRange,
} from "@/definitions/activity.defn";
import { client } from "@/lib/orpc";
import { useFullTime } from "@/lib/useFullTime";
import { useNow } from "@/lib/useNow";

import { dayKey } from "../-chat/threadData";
import { useActivityConnection } from "./activityConnection";
import { EntriesLoad, EntryList } from "./ActivityEntries";
import { rangeStart } from "./activityRange";
import { activityUpdate } from "./activityUpdate";
import {
  type Paging,
  savedScrollTop,
  savedView,
  saveScrollTop,
  saveView,
  type ShownEntries,
  VIEW_KEY,
  viewIdOf,
} from "./activityViews";
import { activityQueryKey } from "./useActivityStream";
import { useEntryDialog } from "./useEntryDialog";

const PAGE_SIZE = 20;
const SEARCH_LIMIT = 100;
const SEARCH_DELAY_MS = 300;
const READING_SCROLL_TOP = 40;
const DAY_MS = 24 * 60 * 60 * 1000;

export type ActivityFilters = {
  minLevel: ActivityLevel;
  range: ActivityRange | undefined;
};

function sameEntries(a: readonly ActivityDto[], b: readonly ActivityDto[]) {
  return (
    a.length === b.length &&
    a.every((entry, index) => entry.id === b[index]?.id)
  );
}

function hasNewEntries(
  shown: readonly ActivityDto[],
  fresh: readonly ActivityDto[],
) {
  const ids = new Set(shown.map((entry) => entry.id));
  return fresh.some((entry) => !ids.has(entry.id));
}

function dayHeading(i18n: I18n, date: Date, now: Date, timeZone: string) {
  const [day, today] = [date, now].map((value) =>
    Date.parse(dayKey(value, timeZone)),
  );
  const days = Math.round(((today ?? 0) - (day ?? 0)) / DAY_MS);
  if (days <= 0) return i18n._(msg`Today`);
  if (days === 1) return i18n._(msg`Yesterday`);
  return new Intl.DateTimeFormat(i18n.locale, {
    weekday: "long",
    month: "short",
    day: "numeric",
    ...(date.getFullYear() === now.getFullYear() ? {} : { year: "numeric" }),
  }).format(date);
}

function groupByDay(entries: readonly ActivityDto[], timeZone: string) {
  const groups: { day: string; date: Date; entries: ActivityDto[] }[] = [];
  for (const entry of entries) {
    const day = dayKey(entry.createdAt, timeZone);
    const last = groups.at(-1);
    if (last?.day === day) last.entries.push(entry);
    else groups.push({ day, date: entry.createdAt, entries: [entry] });
  }
  return groups;
}

export function ActivityPage({
  minLevel,
  range,
  onFiltersChange,
}: ActivityFilters & {
  onFiltersChange: (filters: ActivityFilters, viewId: string) => void;
}) {
  const { t } = useLingui();
  const { i18n } = useLinguiCore();
  const router = useRouter();
  const connection = useActivityConnection();
  const fullTime = useFullTime();
  const now = useNow();
  const searchErrorId = useId();
  const [viewId] = useState(() => viewIdOf(router.history.location.state));
  const [saved] = useState(() => savedView(viewId));
  const [text, setText] = useState(saved?.text ?? "");
  const [query, setQuery] = useState(saved?.query ?? "");
  const [paging, setPaging] = useState<Paging>(
    saved?.paging ?? { key: "", cursors: [], page: 0 },
  );
  const [shown, setShown] = useState<ShownEntries | undefined>(saved?.shown);
  const [pending, setPending] = useState(false);
  const [away, setAway] = useState(
    () => savedScrollTop(viewId) > READING_SCROLL_TOP,
  );
  const [changed, setChanged] = useState(false);
  const list = useRef<HTMLElement>(null);
  const input = useRef<HTMLInputElement>(null);

  const levelItems: { value: ActivityLevel; label: string }[] = [
    { value: "verbose", label: t`All entries` },
    { value: "info", label: t`All except skipped` },
    { value: "warning", label: t`Warnings and failures` },
    { value: "failure", label: t`Failures only` },
  ];
  const rangeItems: { value: ActivityRange | null; label: string }[] = [
    { value: null, label: t`Any time` },
    { value: "1h", label: t`Last hour` },
    { value: "24h", label: t`Last 24 hours` },
    { value: "7d", label: t`Last 7 days` },
    { value: "30d", label: t`Last 30 days` },
  ];

  const tooLong = text.trim().length > ACTIVITY_SEARCH_MAX_LENGTH;
  const searching = query !== "";
  const resultKey = JSON.stringify([query, minLevel, range ?? null]);
  const { cursors, page, newestId }: Paging =
    paging.key === resultKey
      ? paging
      : { key: resultKey, cursors: [], page: 0 };
  const cursor = cursors.at(-1);
  const viewKey = JSON.stringify([resultKey, searching ? null : cursor]);
  const since = () => (range === undefined ? undefined : rangeStart(range));

  const pageOptions = (before: string | undefined) => ({
    queryKey: [
      ...activityQueryKey,
      "list",
      minLevel,
      range ?? null,
      before ?? null,
    ],
    queryFn: () =>
      client.activity.list({
        cursor: before,
        limit: PAGE_SIZE,
        minLevel,
        since: since(),
      }),
    staleTime: 0,
    refetchOnMount: "always" as const,
  });
  const listed = useQuery({ ...pageOptions(cursor), enabled: !searching });
  const onOlderPage = !searching && cursor !== undefined;
  const newest = useQuery({ ...pageOptions(undefined), enabled: onOlderPage });
  const found = useQuery({
    queryKey: [...activityQueryKey, "search", query, minLevel, range ?? null],
    queryFn: () =>
      client.activity.search({
        text: query,
        limit: SEARCH_LIMIT,
        minLevel,
        since: since(),
      }),
    enabled: searching,
    staleTime: 0,
    refetchOnMount: "always",
  });
  const current = searching ? found : listed;

  const fresh: ShownEntries | undefined = searching
    ? found.data && {
        key: viewKey,
        source: found.data,
        rows: found.data,
        hasMore: false,
      }
    : listed.data && {
        key: viewKey,
        source: listed.data,
        rows: listed.data.entries,
        hasMore: listed.data.hasMore,
      };
  const turning =
    !searching &&
    shown !== undefined &&
    shown.key !== viewKey &&
    paging.key === resultKey &&
    listed.isPending &&
    listed.fetchStatus === "fetching";
  const visible =
    shown !== undefined && (shown.key === viewKey || turning)
      ? shown
      : undefined;
  const all = visible?.rows;
  const rows = searching
    ? (all ?? []).slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE)
    : (all ?? []);
  const { openEntry, reading, dialog } = useEntryDialog({
    entries: all === undefined ? undefined : rows,
    viewState: { [VIEW_KEY]: viewId },
    fallbackFocus: () => list.current,
  });

  if (
    fresh !== undefined &&
    (shown?.key !== viewKey || shown.source !== fresh.source)
  ) {
    if (
      shown?.key !== viewKey ||
      sameEntries(shown.rows, fresh.rows) ||
      (!away && !reading && !pending)
    ) {
      setShown(fresh);
      if (pending) setPending(false);
    } else if (!pending && hasNewEntries(shown.rows, fresh.rows)) {
      setPending(true);
    }
  }

  const latestId = newest.data?.entries[0]?.id;
  const newerWaiting =
    onOlderPage &&
    latestId !== undefined &&
    newestId !== undefined &&
    latestId > newestId;

  const scroller = () =>
    list.current?.closest<HTMLElement>("[data-page-body]") ?? null;

  useEffect(() => {
    if (tooLong) return;
    const timer = setTimeout(() => {
      setQuery(text.trim());
    }, SEARCH_DELAY_MS);
    return () => {
      clearTimeout(timer);
    };
  }, [text, tooLong]);

  useEffect(() => {
    saveView(viewId, { text, query, paging, shown });
  }, [viewId, text, query, paging, shown]);

  useLayoutEffect(() => {
    const element = scroller();
    if (element === null) return;
    element.scrollTop = savedScrollTop(viewId);
    function read(this: HTMLElement) {
      saveScrollTop(viewId, this.scrollTop);
      setAway(this.scrollTop > READING_SCROLL_TOP);
    }
    element.addEventListener("scroll", read, { passive: true });
    return () => {
      element.removeEventListener("scroll", read);
    };
  }, [viewId]);

  function goToTop() {
    const element = scroller();
    if (element !== null) element.scrollTop = 0;
    list.current?.focus({ preventScroll: true });
  }
  function changeFilters(filters: ActivityFilters) {
    setChanged(true);
    onFiltersChange(filters, viewId);
  }
  function changeText(value: string) {
    setText(value);
    if (value.trim() === "") setQuery("");
  }
  function clearSearch() {
    changeText("");
    input.current?.focus();
  }
  function turnPage(older: boolean) {
    if (turning) return;
    const last = rows.at(-1);
    if (searching) {
      setPaging({ key: resultKey, cursors: [], page: page + (older ? 1 : -1) });
    } else if (!older) {
      setPaging({
        key: resultKey,
        cursors: cursors.slice(0, -1),
        page: 0,
        newestId,
      });
    } else if (last !== undefined) {
      setPaging({
        key: resultKey,
        cursors: [...cursors, last.id],
        page: 0,
        newestId: first ? rows[0]?.id : newestId,
      });
    }
    goToTop();
  }
  function retry() {
    connection.reconnect();
    void current.refetch();
  }

  const update = activityUpdate(current, connection);
  const filtered =
    minLevel === "warning" || minLevel === "failure" || range !== undefined;
  const skippedHidden = minLevel === "info";
  const count = all?.length ?? 0;
  const first = searching ? page === 0 : cursors.length === 0;
  const last = searching
    ? (page + 1) * PAGE_SIZE >= count
    : visible?.hasMore !== true;
  const pageNumber = cursors.length + 1;
  const from = page * PAGE_SIZE + 1;
  const to = Math.min(count, (page + 1) * PAGE_SIZE);
  const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const timeFormat = new Intl.DateTimeFormat(i18n.locale, {
    timeStyle: "short",
  });
  const empty = (
    <EmptyText
      query={query}
      filtered={filtered}
      skippedHidden={skippedHidden}
    />
  );
  const matches =
    count === SEARCH_LIMIT ? (
      <Trans>The {SEARCH_LIMIT} best matches</Trans>
    ) : (
      <Plural
        value={count}
        one="# match, best first"
        other="# matches, best first"
      />
    );

  return (
    <div data-focus-scope className="flex flex-col pb-4">
      <div className="flex min-h-11 flex-col justify-center pb-3 text-sm">
        {all !== undefined && update.stale ? (
          <UpdateNotice {...update} onRetry={retry} />
        ) : (
          <p className="text-muted-foreground">
            <Trans>
              A summary of the assistant’s work, not a complete record.
            </Trans>
          </p>
        )}
      </div>
      <div className="flex flex-col gap-2 pb-3 sm:flex-row sm:items-center">
        <form
          role="search"
          className="flex h-9 min-w-0 shrink-0 items-center gap-2 rounded-md border border-input bg-background ps-2.5 text-sm focus-within:border-ring focus-within:ring-3 focus-within:ring-ring/50 has-aria-invalid:border-destructive sm:max-w-72 sm:flex-1 pointer-coarse:h-11"
          onSubmit={(event) => {
            event.preventDefault();
            if (!tooLong) setQuery(text.trim());
          }}
        >
          <SearchIcon
            aria-hidden
            className="size-4 shrink-0 text-muted-foreground"
          />
          <input
            ref={input}
            name="activity-search"
            aria-label={t`Find in activity`}
            placeholder={t`Find in activity`}
            autoComplete="off"
            enterKeyHint="search"
            aria-invalid={tooLong ? true : undefined}
            aria-describedby={tooLong ? searchErrorId : undefined}
            value={text}
            className="min-w-0 flex-1 bg-transparent outline-none placeholder:text-muted-foreground pointer-coarse:text-base"
            onChange={(event) => {
              changeText(event.target.value);
            }}
          />
          {text !== "" && (
            <button
              type="button"
              aria-label={t`Clear search`}
              className="flex size-9 shrink-0 items-center justify-center rounded-md focus-ring outline-none pointer-coarse:size-11"
              onClick={clearSearch}
            >
              <XIcon aria-hidden className="size-4" />
            </button>
          )}
        </form>
        <div className="grid grid-cols-[3fr_2fr] gap-2 sm:flex">
          <FilterSelect
            label={t`Show`}
            items={levelItems}
            value={minLevel}
            onChange={(next) => {
              if (next !== null) changeFilters({ minLevel: next, range });
            }}
          />
          <FilterSelect
            label={t`Time`}
            items={rangeItems}
            value={range ?? null}
            onChange={(next) => {
              changeFilters({ minLevel, range: next ?? undefined });
            }}
          />
        </div>
      </div>
      <div aria-live="polite">
        {tooLong && (
          <div className="pb-3">
            <FieldError id={searchErrorId}>
              <Trans>
                Use at most {ACTIVITY_SEARCH_MAX_LENGTH} characters.
              </Trans>
            </FieldError>
          </div>
        )}
      </div>
      <p role="status" className="sr-only">
        {all === undefined || turning ? null : searching && count > 0 ? (
          matches
        ) : rows.length === 0 ? (
          empty
        ) : changed && first ? (
          <Plural value={count} one="# entry shown." other="# entries shown." />
        ) : null}
      </p>
      <div role="status" className="sticky top-2 z-10 flex h-0 justify-center">
        {(pending || newerWaiting) && (
          <Button
            type="button"
            variant="floating"
            className="px-4 pointer-coarse:h-11"
            onClick={() => {
              if (newerWaiting) {
                setPaging({ key: resultKey, cursors: [], page: 0 });
              } else if (fresh !== undefined) {
                setShown(fresh);
              }
              setPending(false);
              goToTop();
            }}
          >
            <Trans>Show new entries</Trans>
          </Button>
        )}
      </div>
      <section
        ref={list}
        data-focus-fallback
        tabIndex={-1}
        aria-label={t`Activity`}
        aria-busy={turning}
        className={cn("outline-none", turning && "opacity-60")}
      >
        {all === undefined ? (
          <EntriesLoad
            failed={update.unavailable}
            retrying={update.retrying}
            onRetry={retry}
            error={
              searching ? (
                <Trans>Could not search the activity.</Trans>
              ) : (
                <Trans>Could not load the activity.</Trans>
              )
            }
          />
        ) : rows.length === 0 ? (
          <div className="flex flex-wrap items-center justify-between gap-3 border-y py-4 text-sm">
            <p className="min-w-0 flex-1 basis-56 wrap-anywhere">{empty}</p>
            <div className="flex flex-wrap gap-2">
              {skippedHidden && (
                <EmptyAction
                  onClick={() => {
                    changeFilters({ minLevel: "verbose", range });
                    list.current?.focus({ preventScroll: true });
                  }}
                >
                  <Trans>Include skipped</Trans>
                </EmptyAction>
              )}
              {(searching || filtered) && (
                <EmptyAction
                  onClick={() => {
                    if (filtered) {
                      changeFilters({ minLevel: "info", range: undefined });
                    }
                    clearSearch();
                  }}
                >
                  {!searching ? (
                    <Trans>Clear filters</Trans>
                  ) : filtered ? (
                    <Trans>Clear search and filters</Trans>
                  ) : (
                    <Trans>Clear search</Trans>
                  )}
                </EmptyAction>
              )}
            </div>
          </div>
        ) : searching ? (
          <>
            <p aria-hidden className="pb-2 text-sm text-muted-foreground">
              {matches}
            </p>
            <EntryList
              label={t`Matches`}
              entries={rows}
              time={fullTime}
              onOpen={openEntry}
            />
          </>
        ) : (
          groupByDay(rows, timeZone).map((group) => {
            const heading = dayHeading(
              i18n,
              group.date,
              new Date(now),
              timeZone,
            );
            return (
              <section key={group.day} aria-label={heading}>
                <h2 className="sticky top-0 z-2 bg-background pt-3 pb-2 text-xs font-medium text-muted-foreground">
                  {heading}
                </h2>
                <EntryList
                  entries={group.entries}
                  time={(date) => timeFormat.format(date)}
                  onOpen={openEntry}
                />
              </section>
            );
          })
        )}
        {(!first || !last) && (
          <div className="flex min-h-11 items-center justify-between pt-2 text-sm text-muted-foreground">
            <span className="tabular-nums">
              {searching ? (
                <Trans>
                  {from} to {to} of {count}
                </Trans>
              ) : (
                <Trans>Page {pageNumber}</Trans>
              )}
            </span>
            <span className="flex gap-1">
              <PageButton
                disabled={first || turning}
                onClick={() => {
                  turnPage(false);
                }}
              >
                {searching ? <Trans>Previous</Trans> : <Trans>Newer</Trans>}
              </PageButton>
              <PageButton
                disabled={last || turning}
                onClick={() => {
                  turnPage(true);
                }}
              >
                {searching ? <Trans>Next</Trans> : <Trans>Older</Trans>}
              </PageButton>
            </span>
          </div>
        )}
      </section>
      {dialog}
    </div>
  );
}

function EmptyText({
  query,
  filtered,
  skippedHidden,
}: {
  query: string;
  filtered: boolean;
  skippedHidden: boolean;
}) {
  if (query !== "") {
    return (
      <>
        {filtered ? (
          <Trans>No entry matches “{query}” with these filters.</Trans>
        ) : (
          <Trans>No entry matches “{query}”.</Trans>
        )}
        {skippedHidden && (
          <>
            {" "}
            <Trans>Skipped entries were not searched.</Trans>
          </>
        )}
      </>
    );
  }
  if (filtered) return <Trans>No entry matches these filters.</Trans>;
  return skippedHidden ? (
    <Trans>No completed work, warnings or failures were logged yet.</Trans>
  ) : (
    <Trans>No activity was logged yet.</Trans>
  );
}

function EmptyAction({
  onClick,
  children,
}: {
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <Button
      type="button"
      variant="outline"
      className="pointer-coarse:h-11"
      onClick={onClick}
    >
      {children}
    </Button>
  );
}

function PageButton({
  disabled,
  onClick,
  children,
}: {
  disabled: boolean;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <Button
      type="button"
      variant="ghost"
      size="sm"
      disabled={disabled}
      focusableWhenDisabled
      className="pointer-coarse:h-11"
      onClick={onClick}
    >
      {children}
    </Button>
  );
}

function FilterSelect<Value extends string | null>({
  label,
  items,
  value,
  onChange,
}: {
  label: string;
  items: { value: Value; label: string }[];
  value: Value;
  onChange: (value: Value | null) => void;
}) {
  return (
    <Select items={items} value={value} onValueChange={onChange}>
      <SelectTrigger
        aria-label={label}
        className="rounded-md bg-background text-sm data-placeholder:text-foreground data-[size=default]:h-9 sm:w-auto pointer-coarse:data-[size=default]:h-11"
      >
        <SelectValue />
      </SelectTrigger>
      <SelectContent alignItemWithTrigger={false}>
        {items.map((item) => (
          <SelectItem
            key={item.value ?? "all"}
            value={item.value}
            className="pointer-coarse:min-h-11"
          >
            {item.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
