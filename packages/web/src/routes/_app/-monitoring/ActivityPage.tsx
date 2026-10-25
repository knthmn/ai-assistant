import { useLingui } from "@lingui/react";
import {
  Plural,
  Trans,
  useLingui as useLinguiMacro,
} from "@lingui/react/macro";
import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { cn } from "cn";
import { CircleXIcon, InfoIcon, TriangleAlertIcon } from "lucide-react";
import { type ReactNode, useEffect, useId, useRef, useState } from "react";

import { PageSection } from "@/components/layout/section";
import {
  EmptyState,
  LoadState,
  StatusMessage,
} from "@/components/layout/status";
import { Markdown } from "@/components/Markdown";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { FieldError } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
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

import { activityQueryKey, useActivityStream } from "./useActivityStream";

const FIRST_PAGE = "";
const SEARCH_DELAY_MS = 300;
const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;

const rangeDurationMs: Record<ActivityRange, number> = {
  "1h": HOUR_MS,
  "24h": DAY_MS,
  "7d": 7 * DAY_MS,
  "30d": 30 * DAY_MS,
};

function rangeSince(range: ActivityRange | undefined) {
  return range === undefined
    ? undefined
    : new Date(Date.now() - rangeDurationMs[range]);
}

export type ActivityFilters = {
  minLevel: ActivityLevel;
  range: ActivityRange | undefined;
};

type ResultSummary = { query: string; count: number };
type FocusTarget = { id: string; seq: number; viewKey: string };

function entryElementId(id: string) {
  return `activity-entry-${id}`;
}

export function ActivityPage({
  minLevel,
  range,
  onFiltersChange,
}: ActivityFilters & {
  onFiltersChange: (filters: ActivityFilters) => void;
}) {
  const { t } = useLinguiMacro();
  const searchId = useId();
  const searchErrorId = useId();
  const levelId = useId();
  const rangeId = useId();
  const levelItems: { value: ActivityLevel; label: string }[] = [
    { value: "verbose", label: t`Detail and above` },
    { value: "info", label: t`Info and above` },
    { value: "warning", label: t`Warning and above` },
    { value: "failure", label: t`Failed only` },
  ];
  const rangeItems: { value: ActivityRange | null; label: string }[] = [
    { value: null, label: t`All time` },
    { value: "1h", label: t`Last hour` },
    { value: "24h", label: t`Last 24 hours` },
    { value: "7d", label: t`Last 7 days` },
    { value: "30d", label: t`Last 30 days` },
  ];
  const [searchText, setSearchText] = useState("");
  const [searchQuery, setSearchQuery] = useState("");
  const [focusTarget, setFocusTarget] = useState<FocusTarget>();
  const focusSeq = useRef(0);
  const searchTooLong = searchText.trim().length > ACTIVITY_SEARCH_MAX_LENGTH;
  const levelFiltered = minLevel === "warning" || minLevel === "failure";
  const searchMinLevel = levelFiltered ? minLevel : undefined;

  useEffect(() => {
    const query = searchText.trim();
    if (query === "" || query.length > ACTIVITY_SEARCH_MAX_LENGTH) return;
    const timer = setTimeout(() => {
      setSearchQuery(query);
    }, SEARCH_DELAY_MS);
    return () => {
      clearTimeout(timer);
    };
  }, [searchText]);

  useEffect(() => {
    if (focusTarget === undefined) return;
    document.getElementById(entryElementId(focusTarget.id))?.focus();
  }, [focusTarget]);

  const list = useInfiniteQuery({
    queryKey: [...activityQueryKey, "list", minLevel, range ?? null],
    queryFn: ({ pageParam }) =>
      client.activity.list({
        cursor: pageParam === FIRST_PAGE ? undefined : pageParam,
        minLevel,
        since: rangeSince(range),
      }),
    initialPageParam: FIRST_PAGE,
    getNextPageParam: (page) =>
      page.hasMore ? page.entries.at(-1)?.id : undefined,
    staleTime: 0,
    refetchOnMount: "always",
  });
  const search = useQuery({
    queryKey: [
      ...activityQueryKey,
      "search",
      searchQuery,
      searchMinLevel ?? null,
      range ?? null,
    ],
    queryFn: () =>
      client.activity.search({
        text: searchQuery,
        minLevel: searchMinLevel,
        since: rangeSince(range),
      }),
    enabled: searchQuery !== "",
    staleTime: 0,
  });
  useActivityStream();

  const searching = searchQuery !== "";
  const entries = searching
    ? (search.data ?? [])
    : (list.data?.pages.flatMap((page) => page.entries) ?? []);
  const loaded = searching
    ? search.data !== undefined
    : list.data !== undefined;
  const fetching = searching ? search.isFetching : list.isFetching;
  const failed = searching
    ? search.isError && !search.isFetching
    : list.isError && !list.isFetching;

  const viewKey = JSON.stringify([searchQuery, minLevel, range ?? null]);
  const [summaryKey, setSummaryKey] = useState(viewKey);
  const [summary, setSummary] = useState<ResultSummary & { key: number }>();
  if (loaded && !fetching && summaryKey !== viewKey) {
    setSummaryKey(viewKey);
    setSummary((previous) => ({
      query: searchQuery,
      count: entries.length,
      key: (previous?.key ?? 0) + 1,
    }));
  }
  if (focusTarget !== undefined && focusTarget.viewKey !== viewKey) {
    setFocusTarget(undefined);
  }

  async function loadOlder() {
    const requestedViewKey = viewKey;
    const result = await list.fetchNextPage();
    if (result.isFetchNextPageError) return;
    const first = result.data?.pages.at(-1)?.entries[0];
    if (first === undefined) return;
    focusSeq.current += 1;
    setFocusTarget({
      id: first.id,
      seq: focusSeq.current,
      viewKey: requestedViewKey,
    });
  }

  return (
    <PageSection
      title={<Trans>Activity</Trans>}
      description={
        <Trans>
          A record of work the assistant completed, partially completed or could
          not complete.
        </Trans>
      }
    >
      <div className="flex max-w-4xl flex-col gap-4">
        <form
          role="search"
          className="flex flex-col gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            if (!searchTooLong) setSearchQuery(searchText.trim());
          }}
        >
          <label htmlFor={searchId} className="text-sm font-medium">
            <Trans>Search activity</Trans>
          </label>
          <Input
            id={searchId}
            name="activity-search"
            type="search"
            value={searchText}
            autoComplete="off"
            aria-invalid={searchTooLong ? true : undefined}
            aria-describedby={searchTooLong ? searchErrorId : undefined}
            className="w-full"
            onChange={(event) => {
              const next = event.target.value;
              setSearchText(next);
              if (next.trim() === "") setSearchQuery("");
            }}
          />
          <div aria-live="polite">
            {searchTooLong ? (
              <FieldError id={searchErrorId}>
                <Trans>
                  Use at most {ACTIVITY_SEARCH_MAX_LENGTH} characters to search
                  activity.
                </Trans>
              </FieldError>
            ) : null}
          </div>
        </form>
        <div className="flex flex-col gap-4 sm:flex-row sm:items-end">
          <div className="flex min-w-0 flex-1 flex-col gap-2 sm:max-w-64">
            <label htmlFor={levelId} className="text-sm font-medium">
              <Trans>Minimum level</Trans>
            </label>
            <Select
              items={levelItems}
              value={minLevel}
              onValueChange={(next) => {
                if (next !== null) onFiltersChange({ minLevel: next, range });
              }}
            >
              <SelectTrigger id={levelId}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {levelItems.map((item) => (
                  <SelectItem key={item.value} value={item.value}>
                    {item.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="flex min-w-0 flex-1 flex-col gap-2 sm:max-w-64">
            <label htmlFor={rangeId} className="text-sm font-medium">
              <Trans>Time range</Trans>
            </label>
            <Select
              items={rangeItems}
              value={range ?? null}
              onValueChange={(next) => {
                onFiltersChange({ minLevel, range: next ?? undefined });
              }}
            >
              <SelectTrigger id={rangeId}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {rangeItems.map((item) => (
                  <SelectItem key={item.value ?? "all"} value={item.value}>
                    {item.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        </div>
        {searching && minLevel === "info" ? (
          <p className="text-sm text-muted-foreground">
            <Trans>Search also includes Detail entries.</Trans>
          </p>
        ) : null}
      </div>

      <p role="status" className="sr-only">
        {summary === undefined ? null : (
          <span key={summary.key}>
            <ResultSummaryText summary={summary} />
          </span>
        )}
      </p>

      {!loaded ? (
        <LoadState
          failed={failed}
          retrying={fetching}
          onRetry={() => {
            if (searching) void search.refetch();
            else void list.refetch();
          }}
          loading={
            searching ? (
              <Trans>Searching activity…</Trans>
            ) : (
              <Trans>Loading activity…</Trans>
            )
          }
          error={
            searching ? (
              <Trans>Could not search activity. Try again.</Trans>
            ) : (
              <Trans>Could not load activity. Try again.</Trans>
            )
          }
        />
      ) : entries.length === 0 ? (
        <EmptyState action={null}>
          {searching ? (
            <Trans>
              No activity matches “{searchQuery}”. Change the words, minimum
              level or time range.
            </Trans>
          ) : range !== undefined && levelFiltered ? (
            <Trans>
              No activity at this level in this time range. Choose a lower
              minimum level or a longer time range.
            </Trans>
          ) : range !== undefined ? (
            <Trans>
              No activity in this time range. Choose a longer time range or all
              time.
            </Trans>
          ) : levelFiltered ? (
            <Trans>
              No activity at this level. Choose a lower minimum level.
            </Trans>
          ) : minLevel === "info" ? (
            <Trans>
              Activity appears after the assistant completes work. To also see
              routine details, choose “Detail and above”.
            </Trans>
          ) : (
            <Trans>
              Activity appears after the assistant completes work or decides
              that a background input needs no action.
            </Trans>
          )}
        </EmptyState>
      ) : (
        <ActivityTable entries={entries} />
      )}

      <div className="flex flex-col items-start gap-2">
        {!searching && list.data !== undefined && list.hasNextPage ? (
          <Button
            type="button"
            variant="outline"
            isPending={list.isFetchingNextPage}
            onClick={() => void loadOlder()}
          >
            <Trans>Load older activity</Trans>
          </Button>
        ) : null}
        <StatusMessage tone="error">
          {!searching && list.isFetchNextPageError ? (
            <Trans>Could not load older activity. Try again.</Trans>
          ) : null}
        </StatusMessage>
      </div>
    </PageSection>
  );
}

function ResultSummaryText({
  summary: { query, count },
}: {
  summary: ResultSummary;
}) {
  if (query === "") {
    return (
      <Plural
        value={count}
        _0="No activity matches the filters."
        one="# activity entry shown."
        other="# activity entries shown."
      />
    );
  }
  return (
    <Plural
      value={count}
      _0={`No activity matches “${query}”.`}
      one={`# activity entry matches “${query}”.`}
      other={`# activity entries match “${query}”.`}
    />
  );
}

const headerCellClass =
  "sticky top-0 z-1 bg-background px-2 py-2 text-start text-xs font-medium whitespace-nowrap text-muted-foreground shadow-[inset_0_-1px_0_var(--color-border)]";

const rowToneClass: Record<ActivityLevel, string | undefined> = {
  verbose: "text-muted-foreground",
  info: undefined,
  warning: "bg-warning/5",
  failure: "bg-destructive/5",
};

function ActivityTable({ entries }: { entries: ActivityDto[] }) {
  const { i18n } = useLingui();
  const [currentYear] = useState(() => new Date().getFullYear());
  const formats = {
    date: new Intl.DateTimeFormat(i18n.locale, {
      month: "short",
      day: "numeric",
    }),
    dateWithYear: new Intl.DateTimeFormat(i18n.locale, {
      year: "numeric",
      month: "short",
      day: "numeric",
    }),
    time: new Intl.DateTimeFormat(i18n.locale, { timeStyle: "medium" }),
    full: new Intl.DateTimeFormat(i18n.locale, {
      dateStyle: "full",
      timeStyle: "long",
    }),
  };

  return (
    <table className="w-full border-collapse text-sm">
      <caption className="sr-only">
        <Trans>Activity entries</Trans>
      </caption>
      <thead>
        <tr>
          <th scope="col" colSpan={2} className={headerCellClass}>
            <Trans>Time</Trans>
          </th>
          <th scope="col" className={headerCellClass}>
            <Trans>Level</Trans>
          </th>
          <th scope="col" className={headerCellClass}>
            <Trans>Message</Trans>
          </th>
        </tr>
      </thead>
      <tbody>
        {entries.map((entry) => (
          <ActivityRow
            key={entry.id}
            entry={entry}
            date={formatAligned(
              entry.createdAt.getFullYear() === currentYear
                ? formats.date
                : formats.dateWithYear,
              entry.createdAt,
            )}
            time={formatAligned(formats.time, entry.createdAt)}
            fullDate={formats.full.format(entry.createdAt)}
          />
        ))}
      </tbody>
    </table>
  );
}

function ActivityRow({
  entry,
  date,
  time,
  fullDate,
}: {
  entry: ActivityDto;
  date: ReactNode;
  time: ReactNode;
  fullDate: string;
}) {
  const levelId = useId();
  const dateId = useId();
  const timeId = useId();

  return (
    <tr
      id={entryElementId(entry.id)}
      tabIndex={-1}
      aria-labelledby={`${levelId} ${dateId} ${timeId}`}
      className={cn(
        "scroll-mt-10 border-b align-top outline-none focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring",
        rowToneClass[entry.level],
      )}
    >
      <th
        scope="row"
        className="py-2.5 ps-2 pe-1 text-end text-xs leading-4 font-normal whitespace-pre text-muted-foreground tabular-nums"
      >
        <time
          id={dateId}
          dateTime={entry.createdAt.toISOString()}
          title={fullDate}
        >
          {date}
        </time>
      </th>
      <td className="py-2.5 ps-1 pe-2 text-start text-xs leading-4 whitespace-pre tabular-nums">
        <time
          id={timeId}
          dateTime={entry.createdAt.toISOString()}
          title={fullDate}
        >
          {time}
        </time>
      </td>
      <td className="px-2 py-1.5">
        <ActivityLevelBadge id={levelId} level={entry.level} />
      </td>
      <td className="w-full max-w-0 px-2 py-2">
        <Markdown
          id={`activity-${entry.id}`}
          text={entry.text}
          headingOffset={2}
          relativeLinks="text"
          className="space-y-1.5 leading-5 [&_h3]:text-sm [&_h4]:text-sm [&_li]:my-0.5 [&_pre]:p-2 [&_pre]:text-xs"
        />
      </td>
    </tr>
  );
}

function formatAligned(format: Intl.DateTimeFormat, date: Date): ReactNode {
  return format.formatToParts(date).map(({ type, value }, index) =>
    (type === "day" || type === "hour") && /^\p{Nd}$/u.test(value) ? (
      <span key={index} className="inline-block min-w-[2ch] text-end">
        {value}
      </span>
    ) : (
      value
    ),
  );
}

function ActivityLevelBadge({
  id,
  level,
}: {
  id: string;
  level: ActivityLevel;
}) {
  if (level === "verbose") {
    return (
      <Badge variant="muted" id={id}>
        <Trans>Detail</Trans>
      </Badge>
    );
  }
  if (level === "info") {
    return (
      <Badge variant="muted" id={id}>
        <InfoIcon aria-hidden />
        <Trans>Info</Trans>
      </Badge>
    );
  }
  if (level === "warning") {
    return (
      <Badge variant="warning" id={id}>
        <TriangleAlertIcon aria-hidden />
        <Trans>Warning</Trans>
      </Badge>
    );
  }
  return (
    <Badge variant="destructive" id={id}>
      <CircleXIcon aria-hidden />
      <Trans>Failed</Trans>
    </Badge>
  );
}
