import type { HistoryState } from "@tanstack/react-router";

import type { ActivityDto } from "@/definitions/activity.defn";

import { overlayValue } from "../-chat/overlayHistory";

export const VIEW_KEY = "activityView";
const VIEWS_MAX = 10;

export type Paging = {
  key: string;
  cursors: readonly string[];
  page: number;
  newestId?: string | undefined;
};

export type ShownEntries = {
  key: string;
  source: unknown;
  rows: readonly ActivityDto[];
  hasMore: boolean;
};

export type SavedView = {
  text: string;
  query: string;
  paging: Paging;
  shown: ShownEntries | undefined;
};

const views = new Map<string, SavedView>();
const scrollTops = new Map<string, number>();
let openedEntry: ActivityDto | undefined;

export function viewIdOf(state: HistoryState): string {
  const id = overlayValue(state, VIEW_KEY) ?? overlayValue(state, "__TSR_key");
  return typeof id === "string" ? id : "";
}

export function savedView(id: string): SavedView | undefined {
  return views.get(id);
}

export function saveView(id: string, view: SavedView) {
  views.delete(id);
  views.set(id, view);
  const oldest = views.keys().next().value;
  if (views.size > VIEWS_MAX && oldest !== undefined) {
    views.delete(oldest);
    scrollTops.delete(oldest);
  }
}

export function savedScrollTop(id: string): number {
  return scrollTops.get(id) ?? 0;
}

export function saveScrollTop(id: string, top: number) {
  scrollTops.set(id, top);
}

export function rememberOpenedEntry(entry: ActivityDto) {
  openedEntry = entry;
}

export function rememberedEntry(id: string): ActivityDto | undefined {
  return openedEntry?.id === id ? openedEntry : undefined;
}

export function clearActivityViews() {
  views.clear();
  scrollTops.clear();
  openedEntry = undefined;
}
