import type { MessageDescriptor } from "@lingui/core";
import { msg } from "@lingui/core/macro";
import { Plural, Trans, useLingui } from "@lingui/react/macro";
import { useInfiniteQuery } from "@tanstack/react-query";
import { Link, useNavigate, useSearch } from "@tanstack/react-router";
import {
  ExternalLinkIcon,
  MessageSquareTextIcon,
  PlayIcon,
  SearchIcon,
  SlidersHorizontalIcon,
} from "lucide-react";
import { type ReactNode, useEffect, useId, useRef, useState } from "react";

import { EmptyState, LoadState } from "@/components/layout/status";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import { FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { textLinkClass } from "@/components/ui/text-link";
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
import { threadLocation } from "./chatView";
import { FileKindIcon } from "./FileKindIcon";
import {
  activeFilterCount,
  browserQuery,
  browserScope,
  browserTab,
  type DocKind,
  docKinds,
  groupByMonth,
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
  const filtered = activeFilterCount(search) > 0 || query.query !== undefined;

  return (
    <div className="flex min-w-0 flex-1 flex-col">
      <PanelHeader closeLabel={t`Close media, links and docs`}>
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
          className="flex min-h-0 min-w-0 flex-1 flex-col gap-0"
        >
          <div className="border-b pt-3 pb-3">
            <div className="mx-auto flex max-w-4xl flex-col gap-3 px-3">
              <TabsList className="w-full">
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
  const count = activeFilterCount(search);
  const [open, setOpen] = useState(count > 0);
  return (
    <>
      <div className="flex items-center gap-2">
        <SearchField value={search.q ?? ""} update={update} />
        <Button
          type="button"
          variant={open ? "secondary" : "ghost"}
          size="icon-touch"
          aria-expanded={open}
          aria-controls={filtersId}
          aria-label={count === 0 ? t`Filters` : t`Filters, ${count} active`}
          className="relative"
          onClick={() => {
            setOpen((value) => !value);
          }}
        >
          <SlidersHorizontalIcon aria-hidden className="size-5" />
          {count > 0 && (
            <Badge aria-hidden className="absolute -end-0.5 -top-0.5">
              {count}
            </Badge>
          )}
        </Button>
      </div>
      <div
        id={filtersId}
        hidden={!open}
        className="grid grid-cols-2 gap-x-3 gap-y-2"
      >
        <FilterSelect
          label={t`Sender`}
          value={search.sender ?? ANY}
          items={[
            { value: ANY, label: t`Anyone` },
            { value: "user", label: t`You` },
            { value: "assistant", label: t`Assistant` },
          ]}
          onChange={(value) => {
            update((previous) => ({
              ...previous,
              sender:
                value === "user" || value === "assistant" ? value : undefined,
            }));
          }}
        />
        <ScopeSelect search={search} update={update} />
        {tab === "docs" && (
          <FilterSelect
            label={t`Type`}
            value={search.type ?? ANY}
            items={[
              { value: ANY, label: t`All types` },
              { value: "pdf", label: t`PDF` },
              { value: "text", label: t`Text and code` },
              { value: "audio", label: t`Audio` },
              { value: "other", label: t`Other` },
            ]}
            onChange={(value) => {
              update((previous) => ({
                ...previous,
                type: docKinds.find((kind) => kind === value),
              }));
            }}
          />
        )}
        <DateFilter
          label={t`From`}
          value={search.from}
          onChange={(from) => {
            update((previous) => ({ ...previous, from }));
          }}
        />
        <DateFilter
          label={t`To`}
          value={search.to}
          onChange={(to) => {
            update((previous) => ({ ...previous, to }));
          }}
        />
      </div>
    </>
  );
}

function SearchField({
  value,
  update,
}: {
  value: string;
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
        placeholder={t`Search`}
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
        className="w-full ps-9"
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
  const id = useId();
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <FieldLabel htmlFor={id}>{label}</FieldLabel>
      <Select
        items={items}
        value={value}
        onValueChange={(next) => {
          if (next !== null) onChange(next);
        }}
      >
        <SelectTrigger id={id}>
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {items.map((item) => (
            <SelectItem key={item.value} value={item.value}>
              {item.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}

function ScopeSelect({
  search,
  update,
}: {
  search: MediaBrowserParams;
  update: (change: SearchUpdate) => void;
}) {
  const { t } = useLingui();
  const scope = browserScope(search);
  const home =
    scope === MEDIA_SCOPE_ALL ? (search.origin ?? MAIN_THREAD) : scope;
  return (
    <FilterSelect
      label={t`Show from`}
      value={scope === MEDIA_SCOPE_ALL ? MEDIA_SCOPE_ALL : home}
      items={[
        {
          value: home,
          label: home === MAIN_THREAD ? t`Main chat` : t`This thread`,
        },
        { value: MEDIA_SCOPE_ALL, label: t`All threads` },
      ]}
      onChange={(value) => {
        update((previous) =>
          value === MEDIA_SCOPE_ALL
            ? {
                ...previous,
                scope: MEDIA_SCOPE_ALL,
                origin: home === MAIN_THREAD ? undefined : home,
              }
            : { ...previous, scope: home, origin: undefined },
        );
      }}
    />
  );
}

function DateFilter({
  label,
  value,
  onChange,
}: {
  label: string;
  value: string | undefined;
  onChange: (value: string | undefined) => void;
}) {
  const id = useId();
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <FieldLabel htmlFor={id}>{label}</FieldLabel>
      <Input
        id={id}
        type="date"
        value={value ?? ""}
        onChange={(event) => {
          const next = event.currentTarget.value;
          onChange(next === "" ? undefined : next);
        }}
        className="w-full min-w-0"
      />
    </div>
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

function ResultList({
  loaded,
  failed,
  retrying,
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
  retrying: boolean;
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
      <div className="mx-auto max-w-4xl">
        {!loaded ? (
          <LoadState
            className="items-center px-3 py-12"
            failed={failed}
            retrying={retrying}
            onRetry={onRetry}
            loading={<Trans>Loading…</Trans>}
            error={<Trans>Could not load the list.</Trans>}
          />
        ) : total === 0 ? (
          <div className="p-3">{empty}</div>
        ) : (
          <>
            <p role="status" className="sr-only">
              <Plural value={total} one="# item" other="# items" />
            </p>
            {children}
            {hasMore && (
              <div ref={sentinel} className="flex justify-center p-3">
                {moreFailed ? (
                  <Button type="button" variant="outline" onClick={onLoadMore}>
                    <Trans>Load older items</Trans>
                  </Button>
                ) : (
                  <p role="status" className="text-sm text-muted-foreground">
                    <Trans>Loading older items…</Trans>
                  </p>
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
  if (filtered) {
    return (
      <EmptyState
        action={
          <Link
            to="/media"
            search={(previous) => ({
              tab: previous.tab,
              scope:
                previous.scope === MEDIA_SCOPE_ALL
                  ? previous.origin
                  : previous.scope,
            })}
            className={textLinkClass}
          >
            <Trans>Clear search and filters</Trans>
          </Link>
        }
      >
        <Trans>Nothing matches this search and these filters.</Trans>
      </EmptyState>
    );
  }
  return (
    <EmptyState>
      {tab === "media" ? (
        <Trans>
          No photos or videos yet. Images and videos that you or the assistant
          send in the chat show here.
        </Trans>
      ) : tab === "docs" ? (
        <Trans>
          No documents yet. Other files that you or the assistant send in the
          chat show here.
        </Trans>
      ) : (
        <Trans>
          No links yet. Links in the messages of the chat show here.
        </Trans>
      )}
    </EmptyState>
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
        className="sticky top-0 z-10 bg-background px-3 py-2 text-sm font-medium text-muted-foreground"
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
        className,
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
      retrying={pages.isFetching}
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
            <ul className="grid grid-cols-3 gap-1 px-3 sm:grid-cols-4">
              {group.map((item) => (
                <MediaTile key={item.id} item={item} />
              ))}
            </ul>
          ) : (
            <ul className="flex flex-col px-1">
              {group.map((item) => (
                <DocRow key={item.id} item={item} />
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
  const video = attachmentKind(item.mediaType) === "video";
  const name = item.name;
  const date = new Intl.DateTimeFormat(i18n.locale, {
    dateStyle: "medium",
  }).format(item.createdAt);
  const label = video ? t`Video: ${name}, ${date}` : t`Image: ${name}, ${date}`;
  return (
    <li className="relative aspect-square">
      <button
        type="button"
        aria-label={label}
        title={item.name}
        onClick={() => {
          openMedia?.(item.id, { fromList: true });
        }}
        className="relative size-full overflow-hidden rounded-lg bg-muted focus-ring outline-1 -outline-offset-1 outline-media-edge"
      >
        {video ? (
          <>
            <video
              src={attachmentUrl(item.id)}
              muted
              playsInline
              preload="metadata"
              aria-hidden
              tabIndex={-1}
              className="pointer-events-none size-full object-cover"
            />
            <span
              aria-hidden
              className="absolute inset-0 flex items-center justify-center"
            >
              <span className="flex size-10 items-center justify-center rounded-full bg-background/80 text-foreground backdrop-blur-sm">
                <PlayIcon className="size-5 translate-x-px fill-current" />
              </span>
            </span>
          </>
        ) : (
          <img
            src={attachmentThumbnailUrl(item.id)}
            alt=""
            loading="lazy"
            draggable={false}
            className="size-full object-cover"
          />
        )}
      </button>
      <ShowInChatLink
        item={item}
        className="absolute end-1 top-1 bg-background/80 backdrop-blur-sm"
      />
    </li>
  );
}

function ItemDate({ date }: { date: Date }) {
  const { i18n } = useLingui();
  return (
    <time dateTime={date.toISOString()}>
      {new Intl.DateTimeFormat(i18n.locale, { dateStyle: "medium" }).format(
        date,
      )}
    </time>
  );
}

const ROW_CLASS =
  "flex min-w-0 flex-1 items-center gap-3 rounded-lg px-2 py-2 text-start focus-ring outline-none hover:bg-muted";

function DocRow({ item }: { item: MediaItemDto }) {
  const { i18n } = useLingui();
  const openMedia = useOpenMedia();
  return (
    <li className="flex items-center gap-1">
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
          className="size-6 shrink-0 text-muted-foreground"
        />
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="truncate text-sm" title={item.name}>
            {item.name}
          </span>
          <span className="text-xs text-muted-foreground">
            {formatFileSize(item.size, i18n.locale)} ·{" "}
            <ItemDate date={item.createdAt} />
          </span>
        </span>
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
      retrying={pages.isFetching}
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
          <ul className="flex flex-col px-1">
            {group.map((link) => (
              <LinkRow key={link.id} link={link} />
            ))}
          </ul>
        )}
      />
    </ResultList>
  );
}

function LinkRow({ link }: { link: LinkDto }) {
  const { preview } = link;
  const label =
    preview !== null && preview.title !== ""
      ? preview.title
      : (link.title ?? link.url);
  return (
    <li className="flex items-center gap-1">
      <a
        href={link.url}
        target="_blank"
        rel="noopener noreferrer"
        className={ROW_CLASS}
      >
        {preview !== null && preview.image !== null && (
          <img
            src={linkPreviewImageUrl(preview.id)}
            alt=""
            loading="lazy"
            draggable={false}
            className="size-12 shrink-0 rounded-md bg-muted object-cover outline-1 -outline-offset-1 outline-media-edge"
          />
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
              className="truncate text-xs text-muted-foreground"
              title={preview.description}
            >
              {preview.description}
            </span>
          )}
          <span className="text-xs text-muted-foreground">
            {link.domain} · <ItemDate date={link.createdAt} />
          </span>
        </span>
      </a>
      <ShowInChatLink item={link} />
    </li>
  );
}
