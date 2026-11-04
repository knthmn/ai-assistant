import type { InfiniteData } from "@tanstack/react-query";
import * as z from "zod";

import type { AttachmentKind } from "@/definitions/attachment.defn";
import type { LinkPageDto } from "@/definitions/link.defn";
import type { LinkPreviewDto } from "@/definitions/linkPreview.defn";
import {
  MEDIA_SCOPE_ALL,
  MEDIA_SEARCH_MAX_LENGTH,
  type MediaFilter,
  MediaScope,
} from "@/definitions/media.defn";
import { MessageAuthor } from "@/definitions/message.defn";
import { MAIN_THREAD, ThreadRef } from "@/definitions/thread.defn";

export const mediaTabs = ["media", "docs", "links"] as const;
export type MediaTab = (typeof mediaTabs)[number];

export const MEDIA_TAB_KINDS = ["image", "video"] as const;
export const docKinds = ["pdf", "text", "audio", "other"] as const;
export type DocKind = (typeof docKinds)[number];

const LocalDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/u);

export const MediaBrowserSearch = z.object({
  scope: MediaScope.optional().catch(undefined),
  origin: ThreadRef.optional().catch(undefined),
  tab: z.enum(mediaTabs).optional().catch(undefined),
  q: z.string().optional().catch(undefined),
  sender: MessageAuthor.optional().catch(undefined),
  type: z.enum(docKinds).optional().catch(undefined),
  from: LocalDate.optional().catch(undefined),
  to: LocalDate.optional().catch(undefined),
});
export type MediaBrowserParams = z.infer<typeof MediaBrowserSearch>;

export type MediaBrowserQuery = MediaFilter & { scope: MediaScope };
export type MediaViewerList = MediaBrowserQuery & { kinds: AttachmentKind[] };

export function browserScope(search: MediaBrowserParams): MediaScope {
  return search.scope ?? MAIN_THREAD;
}

export function browserTab(search: MediaBrowserParams): MediaTab {
  return search.tab ?? "media";
}

export function localDayStart(value: string, addDays = 0): Date | undefined {
  const [year, month, day] = value.split("-").map(Number);
  if (year === undefined || month === undefined || day === undefined) {
    return undefined;
  }
  const date = new Date(year, month - 1, day + addDays);
  return Number.isNaN(date.getTime()) ? undefined : date;
}

export function browserQuery(search: MediaBrowserParams): MediaBrowserQuery {
  const query = (search.q ?? "")
    .trim()
    .slice(0, MEDIA_SEARCH_MAX_LENGTH)
    .trim();
  const from =
    search.from === undefined ? undefined : localDayStart(search.from);
  const to = search.to === undefined ? undefined : localDayStart(search.to, 1);
  return {
    scope: browserScope(search),
    ...(query === "" ? {} : { query }),
    ...(search.sender === undefined ? {} : { author: search.sender }),
    ...(from === undefined ? {} : { from }),
    ...(to === undefined ? {} : { to }),
  };
}

export function tabKinds(
  tab: Exclude<MediaTab, "links">,
  type: DocKind | undefined,
): AttachmentKind[] {
  if (tab === "media") return [...MEDIA_TAB_KINDS];
  return type === undefined ? [...docKinds] : [type];
}

export function viewerList(
  search: MediaBrowserParams,
): MediaViewerList | undefined {
  const tab = browserTab(search);
  if (tab === "links") return undefined;
  return { ...browserQuery(search), kinds: tabKinds(tab, search.type) };
}

export function activeFilterCount(search: MediaBrowserParams): number {
  return [
    search.sender,
    search.tab === "docs" ? search.type : undefined,
    search.from,
    search.to,
    search.scope === MEDIA_SCOPE_ALL ? search.scope : undefined,
  ].filter((value) => value !== undefined).length;
}

export type MonthGroup<T> = { key: string; date: Date; items: T[] };

export function groupByMonth<T extends { createdAt: Date }>(
  items: readonly T[],
): MonthGroup<T>[] {
  const groups: MonthGroup<T>[] = [];
  for (const item of items) {
    const date = item.createdAt;
    const key = `${String(date.getFullYear())}-${String(date.getMonth())}`;
    const last = groups.at(-1);
    if (last?.key === key) {
      last.items.push(item);
    } else {
      groups.push({
        key,
        date: new Date(date.getFullYear(), date.getMonth(), 1),
        items: [item],
      });
    }
  }
  return groups;
}

export function setLinkPreview<T extends InfiniteData<LinkPageDto>>(
  data: T | undefined,
  preview: LinkPreviewDto,
): T | undefined {
  if (
    data === undefined ||
    !data.pages.some((page) =>
      page.items.some((item) => item.previewId === preview.id),
    )
  ) {
    return data;
  }
  return {
    ...data,
    pages: data.pages.map((page) => ({
      ...page,
      items: page.items.map((item) =>
        item.previewId === preview.id ? { ...item, preview } : item,
      ),
    })),
  };
}
