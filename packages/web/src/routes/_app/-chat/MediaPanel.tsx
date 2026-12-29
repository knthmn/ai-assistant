import type { MessageDescriptor } from "@lingui/core";
import { msg } from "@lingui/core/macro";
import { Plural, Trans, useLingui } from "@lingui/react/macro";
import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { Link, useNavigate, useSearch } from "@tanstack/react-router";
import { cn } from "cn";
import {
  ExternalLinkIcon,
  ImageIcon,
  LinkIcon,
  XIcon,
  MessageSquareTextIcon,
  PlayIcon,
  SearchIcon,
  SlidersHorizontalIcon,
} from "lucide-react";
import { type ReactNode, useEffect, useId, useRef, useState } from "react";

import { Button, buttonVariants } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Popover, PopoverTrigger, PopoverPopup } from "@/components/ui/popover";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  attachmentKind,
  attachmentThumbnailUrl,
  attachmentUrl,
} from "@/definitions/attachment.defn";
import type { LinkDto } from "@/definitions/link.defn";
import { linkPreviewImageUrl } from "@/definitions/linkPreview.defn";
import { MEDIA_SCOPE_ALL, type MediaItemDto } from "@/definitions/media.defn";
import { MAIN_THREAD, threadRefOf } from "@/definitions/thread.defn";
import { formatFileSize } from "@/lib/formatFileSize";
import { orpc } from "@/lib/orpc";

import { CHAT_SHEET_CLASS } from "./chatFrame";
import { threadLocation, threadsOptions } from "./chatView";
import { FileKindIcon } from "./FileKindIcon";
import { FileName } from "./FileName";
import {
  activeFilterCount,
  browserQuery,
  browserScope,
  browserTab,
  type DocKind,
  docKinds,
  groupByMonth,
  localDayStart,
  type MediaBrowserQuery,
  type MediaBrowserParams,
  type MediaTab,
  mediaTabs,
  tabKinds,
} from "./mediaBrowser";
import { useOpenMedia } from "./mediaViewerControls";
import { PanelHeader, PanelHeading } from "./PanelHeader";

export const MEDIA_BROWSER_PAGE_SIZE = 60;
const SEARCH_DELAY_MS = 300;
const ANY = "any";

type SearchUpdate = (previous: MediaBrowserParams) => MediaBrowserParams;

function useBrowserSearch() {
  const search = useSearch({ from: "/_app/_chat/media" });
  const navigate = useNavigate({ from: "/media" });
  const update = (change: SearchUpdate, replace = true) => {
    void navigate({ search: change, replace });
  };
  return [search, update] as const;
}

export function MediaPanel() {
  const { t } = useLingui();
  const [search, update] = useBrowserSearch();
  const tab = browserTab(search);
  const query = browserQuery(search);
  const filtered =
    activeFilterCount(search) > (query.scope === MEDIA_SCOPE_ALL ? 1 : 0) ||
    query.query !== undefined;

  return (
    <div className="flex min-w-0 flex-1 flex-col">
      <PanelHeader fromMedia closeLabel={t`Close media, links and docs`}>
        <PanelHeading>
          <Trans>Media, links and docs</Trans>
        </PanelHeading>
      </PanelHeader>
      <div className={CHAT_SHEET_CLASS}>
        <Tabs
          value={tab}
          onValueChange={(value: MediaTab) => {
            update((previous) => ({ ...previous, tab: value }), false);
          }}
          className="@container flex min-h-0 min-w-0 flex-1 flex-col gap-0"
        >
          <div className="max-h-[60%] overflow-y-auto border-b py-3">
            <div className="mx-auto flex max-w-4xl flex-col gap-3 px-4">
              <TabsList className="w-full max-md:h-13! @2xl:w-80 pointer-coarse:h-13!">
                {mediaTabs.map((value) => (
                  <TabsTrigger key={value} value={value}>
                    {t(TAB_NAMES[value])}
                  </TabsTrigger>
                ))}
              </TabsList>
              <FilterBar search={search} tab={tab} update={update} />
            </div>
          </div>
          <TabsContent value={tab} className="flex min-h-0 flex-1 flex-col">
            {tab === "links" ? (
              <LinkResults
                key={JSON.stringify(query)}
                query={query}
                filtered={filtered}
              />
            ) : (
              <FileResults
                key={`${tab}:${JSON.stringify(query)}:${search.type ?? ""}`}
                tab={tab}
                query={query}
                type={search.type}
                filtered={filtered}
              />
            )}
          </TabsContent>
        </Tabs>
      </div>
    </div>
  );
}

const TAB_NAMES = {
  media: msg`Media`,
  docs: msg`Docs`,
  links: msg`Links`,
} satisfies Record<MediaTab, MessageDescriptor>;

function clearFilters(p: MediaBrowserParams): MediaBrowserParams {
  return {
    tab: p.tab,
    scope: p.scope === MEDIA_SCOPE_ALL ? p.origin : p.scope,
  };
}
function allThreads(p: MediaBrowserParams): MediaBrowserParams {
  return {
    ...p,
    scope: MEDIA_SCOPE_ALL,
    origin: p.scope === MAIN_THREAD ? undefined : p.scope,
  };
}
function useDateLabel({ from, to }: MediaBrowserParams) {
  const { t, i18n } = useLingui();
  const format = new Intl.DateTimeFormat(i18n.locale, { dateStyle: "medium" });
  const start =
    from === undefined ? undefined : format.format(localDayStart(from));
  const end = to === undefined ? undefined : format.format(localDayStart(to));
  if (start !== undefined && end !== undefined) return t`${start} to ${end}`;
  if (start !== undefined) return t`From ${start}`;
  if (end !== undefined) return t`Until ${end}`;
  return undefined;
}
function FilterBar({
  search,
  tab,
  update,
}: {
  search: MediaBrowserParams;
  tab: MediaTab;
  update: (change: SearchUpdate) => void;
}) {
  const { t } = useLingui();
  const filtersId = useId();
  const [open, setOpen] = useState(false);
  const count = activeFilterCount(search);
  const scope = browserScope(search),
    all = scope === MEDIA_SCOPE_ALL;
  const home = all ? (search.origin ?? MAIN_THREAD) : scope;
  const homeThread: SearchUpdate = (p) => ({
    ...p,
    scope: home,
    origin: undefined,
  });
  const senders = { user: t`Sent by you`, assistant: t`Sent by assistant` };
  const types = {
    pdf: t`PDF`,
    text: t`Text and code`,
    audio: t`Audio`,
    other: t`Other`,
  };
  const date = useDateLabel(search);
  const chips: [string, SearchUpdate][] = [];
  if (search.sender !== undefined)
    chips.push([senders[search.sender], (p) => ({ ...p, sender: undefined })]);
  if (all) chips.push([t`All threads`, homeThread]);
  if (tab === "docs" && search.type !== undefined)
    chips.push([types[search.type], (p) => ({ ...p, type: undefined })]);
  if (date !== undefined)
    chips.push([date, (p) => ({ ...p, from: undefined, to: undefined })]);
  return (
    <div className="flex flex-col gap-2 @2xl:flex-row @2xl:flex-wrap @2xl:items-center">
      <div className="flex items-center gap-2 @2xl:w-64">
        <SearchField
          value={search.q ?? ""}
          update={update}
          links={tab === "links"}
        />
        <Button
          type="button"
          variant={open ? "secondary" : "ghost"}
          aria-expanded={open}
          aria-controls={filtersId}
          className="h-11 @2xl:hidden"
          onClick={() => {
            setOpen((v) => !v);
          }}
        >
          <SlidersHorizontalIcon aria-hidden />
          <Trans>Filters</Trans>
        </Button>
      </div>
      <div
        id={filtersId}
        className={cn(
          "grid-cols-2 gap-2 @2xl:flex @2xl:flex-wrap @2xl:items-center",
          open ? "grid" : "hidden",
        )}
      >
        <FilterSelect
          label={t`Sender`}
          value={search.sender ?? ANY}
          items={[
            { value: ANY, label: t`Any sender` },
            { value: "user", label: senders.user },
            { value: "assistant", label: senders.assistant },
          ]}
          onChange={(value) => {
            update((p) => ({
              ...p,
              sender:
                value === "user" || value === "assistant" ? value : undefined,
            }));
          }}
        />
        <FilterSelect
          label={t`Show from`}
          value={scope}
          items={[
            {
              value: home,
              label: home === MAIN_THREAD ? t`Main chat` : t`This thread`,
            },
            { value: MEDIA_SCOPE_ALL, label: t`All threads` },
          ]}
          onChange={(value) => {
            update(value === MEDIA_SCOPE_ALL ? allThreads : homeThread);
          }}
        />
        {tab === "docs" && (
          <FilterSelect
            label={t`Type`}
            value={search.type ?? ANY}
            items={[
              { value: ANY, label: t`Any type` },
              ...docKinds.map((value) => ({ value, label: types[value] })),
            ]}
            onChange={(value) => {
              update((p) => ({
                ...p,
                type: docKinds.find((k) => k === value),
              }));
            }}
          />
        )}
        <Popover>
          <PopoverTrigger
            title={date}
            className={cn(
              "flex h-11 min-w-0 items-center rounded-lg border border-input bg-card px-3 text-start text-sm outline-none focus-ring @2xl:pointer-fine:h-10",
              (tab !== "docs" ||
                (search.from !== undefined && search.to !== undefined)) &&
                "@max-2xl:col-span-2",
              date !== undefined && "border-foreground font-medium",
            )}
          >
            <span className="truncate">{date ?? t`Any date`}</span>
          </PopoverTrigger>
          <PopoverPopup
            align="end"
            aria-label={t`Date`}
            className="flex w-72 flex-col gap-3 p-3"
          >
            {(["from", "to"] as const).map((key) => (
              <label key={key} className="flex items-center gap-3">
                <span className="w-10">{key === "from" ? t`From` : t`To`}</span>
                <Input
                  type="date"
                  value={search[key] ?? ""}
                  onChange={(event) => {
                    const value = event.currentTarget.value;
                    update((p) => ({
                      ...p,
                      [key]: value === "" ? undefined : value,
                    }));
                  }}
                  className="min-w-0 flex-1 max-md:h-11 pointer-coarse:h-11"
                />
              </label>
            ))}
          </PopoverPopup>
        </Popover>
        {count > 0 && (
          <Button
            type="button"
            variant="ghost"
            className="@max-2xl:col-span-2 @max-2xl:h-11 @max-2xl:w-fit pointer-coarse:h-11"
            onClick={() => {
              update((p) => ({ ...clearFilters(p), q: p.q }));
            }}
          >
            <Trans>Clear filters</Trans>
          </Button>
        )}
      </div>
      {!open && chips.length > 0 && (
        <ul
          aria-label={t`Active filters`}
          className="flex flex-wrap gap-2 @2xl:hidden"
        >
          {chips.map(([label, remove]) => (
            <li key={label}>
              <Button
                type="button"
                variant="secondary"
                aria-label={t`Remove filter: ${label}`}
                className="h-11 font-normal"
                onClick={() => {
                  update(remove);
                }}
              >
                {label}
                <XIcon aria-hidden className="text-muted-foreground" />
              </Button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
function SearchField({
  value,
  links,
  update,
}: {
  value: string;
  links: boolean;
  update: (change: SearchUpdate) => void;
}) {
  const { t } = useLingui();
  const [text, setText] = useState(value);
  const [synced, setSynced] = useState(value);
  const timer = useRef<number | undefined>(undefined);
  if (synced !== value) {
    setSynced(value);
    setText(value);
  }
  useEffect(
    () => () => {
      window.clearTimeout(timer.current);
    },
    [],
  );
  return (
    <div className="relative min-w-0 flex-1">
      <SearchIcon
        aria-hidden
        className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground"
      />
      <Input
        type="search"
        aria-label={t`Search files and links`}
        placeholder={links ? t`Search links` : t`Search file names`}
        value={text}
        onChange={(event) => {
          const next = event.currentTarget.value;
          setText(next);
          window.clearTimeout(timer.current);
          timer.current = window.setTimeout(() => {
            setSynced(next);
            update((previous) => ({
              ...previous,
              q: next === "" ? undefined : next,
            }));
          }, SEARCH_DELAY_MS);
        }}
        className="w-full ps-9 placeholder:text-muted-foreground @max-2xl:h-11 pointer-coarse:h-11"
      />
    </div>
  );
}

function FilterSelect({
  label,
  value,
  items,
  onChange,
}: {
  label: string;
  value: string;
  items: { value: string; label: string }[];
  onChange: (value: string) => void;
}) {
  return (
    <Select
      items={items}
      value={value}
      onValueChange={(next) => {
        if (next !== null) onChange(next);
      }}
    >
      <SelectTrigger
        aria-label={label}
        className={cn(
          "min-h-11 text-sm @2xl:w-auto @2xl:pointer-fine:min-h-10",
          value !== items[0]?.value && "border-foreground font-medium",
        )}
      >
        <SelectValue />
      </SelectTrigger>
      <SelectContent alignItemWithTrigger={false}>
        {items.map((item) => (
          <SelectItem
            className="max-md:min-h-11 pointer-coarse:min-h-11"
            key={item.value}
            value={item.value}
          >
            {item.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

function useLoadMore(
  enabled: boolean,
  load: () => void,
): (element: HTMLElement | null) => void {
  const loadRef = useRef(load);
  useEffect(() => {
    loadRef.current = load;
  });
  const [element, setElement] = useState<HTMLElement | null>(null);
  useEffect(() => {
    if (element === null || !enabled) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) loadRef.current();
      },
      { rootMargin: "400px 0px" },
    );
    observer.observe(element);
    return () => {
      observer.disconnect();
    };
  }, [element, enabled]);
  return setElement;
}

const GRID_CLASS = "grid grid-cols-3 gap-1 @lg:grid-cols-4 @2xl:grid-cols-6";
function Loading({ tab, short = false }: { tab: MediaTab; short?: boolean }) {
  const { t } = useLingui();
  const grid = tab === "media";
  return (
    <div
      role="status"
      aria-label={short ? t`Loading older items` : t`Loading`}
      className={cn("pt-3 w-full", grid && GRID_CLASS)}
    >
      {Array.from({ length: short ? 6 : grid ? 24 : 9 }, (_, i) =>
        grid ? (
          <span key={i} className="aspect-square rounded-md bg-muted" />
        ) : (
          <div key={i} className="flex items-center gap-3 border-b py-4">
            <span className="size-6 rounded bg-muted" />
            <span className="h-3.5 w-1/2 rounded bg-muted" />
          </div>
        ),
      )}
    </div>
  );
}
function RetryList({
  more = false,
  onRetry,
}: {
  more?: boolean;
  onRetry: () => void;
}) {
  return (
    <div
      role="status"
      className={cn(
        "flex items-center justify-center gap-3",
        more ? "pt-3" : "flex-col pt-20",
      )}
    >
      <p className="text-destructive-foreground">
        {more ? (
          <Trans>Could not load older items.</Trans>
        ) : (
          <Trans>Could not load the list.</Trans>
        )}
      </p>
      <Button
        type="button"
        variant="outline"
        className="max-md:h-11 pointer-coarse:h-11"
        onClick={onRetry}
      >
        <Trans>Try again</Trans>
      </Button>
    </div>
  );
}
function ResultList({
  loaded,
  failed,
  tab,
  onRetry,
  total,
  empty,
  hasMore,
  loadingMore,
  moreFailed,
  onLoadMore,
  children,
}: {
  loaded: boolean;
  failed: boolean;
  tab: MediaTab;
  onRetry: () => void;
  total: number;
  empty: ReactNode;
  hasMore: boolean;
  loadingMore: boolean;
  moreFailed: boolean;
  onLoadMore: () => void;
  children: ReactNode;
}) {
  const sentinel = useLoadMore(
    hasMore && !loadingMore && !moreFailed,
    onLoadMore,
  );
  return (
    <div className="min-h-0 flex-1 overflow-y-auto pb-6">
      <div className="mx-auto max-w-4xl px-4">
        {!loaded ? (
          failed ? (
            <RetryList onRetry={onRetry} />
          ) : (
            <Loading tab={tab} />
          )
        ) : total === 0 ? (
          empty
        ) : (
          <>
            <p
              role="status"
              className="pt-3 text-sm text-muted-foreground tabular-nums"
            >
              {tab === "media" ? (
                <Plural
                  value={total}
                  one="# photo or video"
                  other="# photos and videos"
                />
              ) : tab === "docs" ? (
                <Plural value={total} one="# document" other="# documents" />
              ) : (
                <Plural value={total} one="# link" other="# links" />
              )}
            </p>
            {children}
            {hasMore && (
              <div ref={sentinel}>
                {moreFailed ? (
                  <RetryList more onRetry={onLoadMore} />
                ) : (
                  <Loading tab={tab} short />
                )}
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}
function EmptyResults({ tab, filtered }: { tab: MediaTab; filtered: boolean }) {
  const [search, update] = useBrowserSearch();
  const scope = browserScope(search);
  const all = scope === MEDIA_SCOPE_ALL;
  const { t } = useLingui();
  const place = all
    ? t`any chat`
    : scope === MAIN_THREAD
      ? t`Main chat`
      : t`this thread`;
  const text = filtered
    ? tab === "media"
      ? t`No photos or videos match.`
      : tab === "docs"
        ? t`No documents match.`
        : t`No links match.`
    : tab === "media"
      ? t`No photos or videos in ${place} yet.`
      : tab === "docs"
        ? t`No documents in ${place} yet.`
        : t`No links in ${place} yet.`;
  return (
    <div
      role="status"
      className="flex flex-col items-center gap-3 pt-20 text-center"
    >
      <p>{text}</p>
      {(filtered || !all) && (
        <Button
          type="button"
          variant="outline"
          className="max-md:h-11 pointer-coarse:h-11"
          onClick={() => {
            update(filtered ? clearFilters : allThreads);
          }}
        >
          {filtered ? (
            <Trans>Clear search and filters</Trans>
          ) : (
            <Trans>Look in all threads</Trans>
          )}
        </Button>
      )}
    </div>
  );
}
function MonthSections<T extends { id: string; createdAt: Date }>({
  items,
  render,
}: {
  items: readonly T[];
  render: (items: T[]) => ReactNode;
}) {
  const { i18n } = useLingui();
  const format = new Intl.DateTimeFormat(i18n.locale, {
    month: "long",
    year: "numeric",
  });
  return (
    <>
      {groupByMonth(items).map((group) => (
        <MonthSection key={group.key} title={format.format(group.date)}>
          {render(group.items)}
        </MonthSection>
      ))}
    </>
  );
}

function MonthSection({
  title,
  children,
}: {
  title: string;
  children: ReactNode;
}) {
  const headingId = useId();
  return (
    <section aria-labelledby={headingId}>
      <h3
        id={headingId}
        className="sticky top-0 z-10 bg-background py-2 text-sm font-medium"
      >
        {title}
      </h3>
      {children}
    </section>
  );
}

function ShowInChatLink({
  item,
  className,
}: {
  item: { messageId: string; threadId: string | null };
  className?: string;
}) {
  const { t } = useLingui();
  return (
    <Link
      {...threadLocation(threadRefOf(item.threadId), item.messageId)}
      aria-label={t`Show in chat`}
      title={t`Show in chat`}
      className={buttonVariants({
        variant: "ghost",
        size: "icon-adaptive",
        className: cn("max-md:size-11", className),
      })}
    >
      <MessageSquareTextIcon aria-hidden />
    </Link>
  );
}

function FileResults({
  tab,
  query,
  type,
  filtered,
}: {
  tab: Exclude<MediaTab, "links">;
  query: MediaBrowserQuery;
  type: DocKind | undefined;
  filtered: boolean;
}) {
  const kinds = tabKinds(tab, type);
  const pages = useInfiniteQuery(
    orpc.chat.media.infiniteOptions({
      input: (before: string | undefined) => ({
        ...query,
        kinds,
        before,
        limit: MEDIA_BROWSER_PAGE_SIZE,
      }),
      initialPageParam: undefined,
      getNextPageParam: (page) =>
        page.offset > 0 ? page.items[0]?.id : undefined,
      retry: false,
      refetchOnWindowFocus: false,
    }),
  );
  const items =
    pages.data?.pages.flatMap((page) => [...page.items].reverse()) ?? [];
  const total = pages.data?.pages[0]?.total ?? 0;
  const { hasNextPage, isFetchingNextPage, fetchNextPage } = pages;
  return (
    <ResultList
      loaded={pages.data !== undefined}
      failed={pages.isError && !pages.isFetching}
      tab={tab}
      onRetry={() => {
        void pages.refetch();
      }}
      total={total}
      empty={<EmptyResults tab={tab} filtered={filtered} />}
      hasMore={hasNextPage}
      loadingMore={isFetchingNextPage}
      moreFailed={pages.isFetchNextPageError}
      onLoadMore={() => {
        if (!isFetchingNextPage) void fetchNextPage();
      }}
    >
      <MonthSections
        items={items}
        render={(group) =>
          tab === "media" ? (
            <ul className={GRID_CLASS}>
              {group.map((item) => (
                <MediaTile key={item.id} item={item} />
              ))}
            </ul>
          ) : (
            <ul className="divide-y">
              {group.map((item) => (
                <DocRow
                  all={query.scope === MEDIA_SCOPE_ALL}
                  key={item.id}
                  item={item}
                />
              ))}
            </ul>
          )
        }
      />
    </ResultList>
  );
}

function MediaTile({ item }: { item: MediaItemDto }) {
  const { t, i18n } = useLingui();
  const openMedia = useOpenMedia();
  const [bad, setBad] = useState(false);
  const video = attachmentKind(item.mediaType) === "video";
  const name = item.name;
  const date = new Intl.DateTimeFormat(i18n.locale, {
    dateStyle: "medium",
  }).format(item.createdAt);
  const label = video ? t`Video: ${name}, ${date}` : t`Image: ${name}, ${date}`;
  return (
    <li className="group/tile relative aspect-square scroll-mt-10">
      <button
        type="button"
        aria-label={label}
        title={item.name}
        onClick={() => {
          openMedia?.(item.id, { fromList: true });
        }}
        className="relative size-full overflow-hidden rounded-md bg-muted focus-ring outline-1 -outline-offset-1 outline-media-edge"
      >
        {bad ? (
          <span className="flex size-full flex-col items-center justify-center gap-1.5 p-2 text-xs text-muted-foreground">
            <ImageIcon aria-hidden className="size-5" />
            <span className="w-full truncate">{item.name}</span>
          </span>
        ) : video ? (
          <video
            src={attachmentUrl(item.id)}
            muted
            playsInline
            preload="metadata"
            aria-hidden
            tabIndex={-1}
            onError={() => {
              setBad(true);
            }}
            className="pointer-events-none size-full object-cover"
          />
        ) : (
          <img
            src={attachmentThumbnailUrl(item.id)}
            alt=""
            loading="lazy"
            draggable={false}
            onError={() => {
              setBad(true);
            }}
            className="size-full object-cover"
          />
        )}
        {video && (
          <span
            aria-hidden
            className="absolute start-1.5 bottom-1.5 flex size-6 items-center justify-center rounded bg-background/90 text-foreground"
          >
            <PlayIcon className="size-3.5 fill-current" />
          </span>
        )}
      </button>
      <ShowInChatLink
        item={item}
        className="absolute end-1 top-1 rounded-md bg-background opacity-0 group-hover/tile:opacity-100 focus-visible:opacity-100 max-md:hidden pointer-coarse:hidden"
      />
    </li>
  );
}

function ThreadLabel({ id }: { id: string | null }) {
  const { t } = useLingui();
  const threads = useQuery(threadsOptions);
  const thread = threads.data?.find((entry) => entry.id === id);
  const label =
    id === null
      ? t`Main chat`
      : thread === undefined
        ? t`Other thread`
        : thread.title === ""
          ? t`Unnamed thread`
          : thread.title;
  return (
    <span className="truncate" title={label}>
      {label}
    </span>
  );
}
function ItemDate({ date }: { date: Date }) {
  const { i18n } = useLingui();
  return (
    <time className="shrink-0" dateTime={date.toISOString()}>
      {new Intl.DateTimeFormat(i18n.locale, { dateStyle: "medium" }).format(
        date,
      )}
    </time>
  );
}

const ROW_CLASS =
  "flex min-h-13 min-w-0 flex-1 items-center gap-3 rounded-md py-2 text-start text-sm outline-none hover:bg-muted focus-ring @2xl:min-h-11 @2xl:px-2 @2xl:-mx-2";

function DocRow({ item, all }: { item: MediaItemDto; all: boolean }) {
  const { i18n } = useLingui();
  const openMedia = useOpenMedia();
  return (
    <li className="flex scroll-mt-10 items-center gap-1 @2xl:gap-3">
      <button
        type="button"
        onClick={() => {
          openMedia?.(item.id, { fromList: true });
        }}
        className={ROW_CLASS}
      >
        <FileKindIcon
          mediaType={item.mediaType}
          name={item.name}
          className="size-5 shrink-0 text-muted-foreground"
        />
        <span className="flex min-w-0 flex-1 flex-col @2xl:flex-row @2xl:items-center @2xl:gap-4">
          <FileName name={item.name} />
          <span className="flex min-w-0 gap-3 text-xs text-muted-foreground tabular-nums @2xl:contents @2xl:text-sm">
            {all && (
              <span className="order-last flex min-w-0 @2xl:order-none @2xl:w-44 @2xl:text-sm">
                <ThreadLabel id={item.threadId} />
              </span>
            )}
            <span className="shrink-0 @2xl:w-18 @2xl:text-end @2xl:text-sm">
              {formatFileSize(item.size, i18n.locale)}
            </span>
            <span className="shrink-0 @2xl:w-26 @2xl:text-end @2xl:text-sm">
              <ItemDate date={item.createdAt} />
            </span>
          </span>
        </span>{" "}
      </button>
      <ShowInChatLink item={item} />
    </li>
  );
}

function LinkResults({
  query,
  filtered,
}: {
  query: MediaBrowserQuery;
  filtered: boolean;
}) {
  const pages = useInfiniteQuery(
    orpc.chat.links.infiniteOptions({
      input: (before: string | undefined) => ({
        ...query,
        before,
        limit: MEDIA_BROWSER_PAGE_SIZE,
      }),
      initialPageParam: undefined,
      getNextPageParam: (page) =>
        page.hasMore ? page.items.at(-1)?.id : undefined,
      retry: false,
      refetchOnWindowFocus: false,
    }),
  );
  const items = pages.data?.pages.flatMap((page) => page.items) ?? [];
  const total = pages.data?.pages[0]?.total ?? items.length;
  const { hasNextPage, isFetchingNextPage, fetchNextPage } = pages;
  return (
    <ResultList
      loaded={pages.data !== undefined}
      failed={pages.isError && !pages.isFetching}
      tab="links"
      onRetry={() => {
        void pages.refetch();
      }}
      total={total}
      empty={<EmptyResults tab="links" filtered={filtered} />}
      hasMore={hasNextPage}
      loadingMore={isFetchingNextPage}
      moreFailed={pages.isFetchNextPageError}
      onLoadMore={() => {
        if (!isFetchingNextPage) void fetchNextPage();
      }}
    >
      <MonthSections
        items={items}
        render={(group) => (
          <ul className="divide-y">
            {group.map((link) => (
              <LinkRow
                all={query.scope === MEDIA_SCOPE_ALL}
                key={link.id}
                link={link}
              />
            ))}
          </ul>
        )}
      />
    </ResultList>
  );
}

function LinkRow({ link, all }: { link: LinkDto; all: boolean }) {
  const [bad, setBad] = useState(false);
  const { preview } = link;
  const label =
    preview !== null && preview.title !== ""
      ? preview.title
      : (link.title ?? link.url);
  return (
    <li className="flex scroll-mt-10 items-center gap-1 @2xl:gap-3">
      <a
        href={link.url}
        target="_blank"
        rel="noopener noreferrer"
        className={ROW_CLASS}
      >
        {preview !== null && preview.image !== null && !bad ? (
          <img
            src={linkPreviewImageUrl(preview.id)}
            onError={() => {
              setBad(true);
            }}
            alt=""
            loading="lazy"
            draggable={false}
            className="size-11 shrink-0 rounded-md bg-muted object-cover outline-1 -outline-offset-1 outline-media-edge"
          />
        ) : (
          <span className="flex size-11 shrink-0 items-center justify-center rounded-md bg-muted">
            <LinkIcon aria-hidden className="size-4 text-muted-foreground" />
          </span>
        )}
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="flex w-full min-w-0 items-center gap-1.5 text-sm">
            <span className="truncate" title={label}>
              {label}
            </span>
            <ExternalLinkIcon
              aria-hidden
              className="size-3.5 shrink-0 text-muted-foreground"
            />
            <span className="sr-only">
              <Trans>(opens in a new tab)</Trans>
            </span>
          </span>
          {preview !== null && preview.description !== "" && (
            <span
              className="truncate text-xs text-muted-foreground @max-2xl:hidden"
              title={preview.description}
            >
              {preview.description}
            </span>
          )}
          <span className="flex min-w-0 flex-wrap gap-x-3 text-xs text-muted-foreground">
            <span className="min-w-0 wrap-anywhere" title={link.domain}>
              {link.domain}
            </span>
            <ItemDate date={link.createdAt} />
            {all && <ThreadLabel id={link.threadId} />}
          </span>
        </span>
      </a>
      <ShowInChatLink item={link} />
    </li>
  );
}
