import { useLocation, useNavigate, useRouter } from "@tanstack/react-router";
import { type ReactNode, useEffect, useRef, useState } from "react";

import type { ActivityDto } from "@/definitions/activity.defn";

import {
  isTopOverlay,
  overlayValue,
  withOverlay,
  withoutOverlay,
} from "../-chat/overlayHistory";
import { rememberedEntry, rememberOpenedEntry } from "./activityViews";
import { EntryDialog } from "./EntryDialog";

const ENTRY_KEY = "activityEntry";

export function useEntryDialog({
  entries,
  viewState,
  fallbackFocus,
}: {
  entries: readonly ActivityDto[] | undefined;
  viewState?: Record<string, unknown>;
  fallbackFocus: () => HTMLElement | null;
}): {
  openEntry: (entry: ActivityDto) => void;
  reading: boolean;
  dialog: ReactNode;
} {
  const router = useRouter();
  const navigate = useNavigate();
  const openedId = useLocation({
    select: (location) => overlayValue(location.state, ENTRY_KEY),
  });
  const entry =
    typeof openedId === "string"
      ? (rememberedEntry(openedId) ??
        entries?.find((candidate) => candidate.id === openedId))
      : undefined;
  const [lastEntry, setLastEntry] = useState(entry);
  if (entry !== undefined && entry !== lastEntry) setLastEntry(entry);
  const closing = useRef(false);
  useEffect(() => {
    closing.current = false;
  }, [openedId]);

  useEffect(() => {
    if (
      openedId === undefined ||
      entries === undefined ||
      entry !== undefined
    ) {
      return;
    }
    void navigate({
      to: ".",
      search: (previous) => previous,
      resetScroll: false,
      state: (previous) => withoutOverlay(previous, ENTRY_KEY),
      replace: true,
    });
  }, [navigate, openedId, entries, entry]);

  function openEntry(next: ActivityDto) {
    if (entry !== undefined) return;
    const stale =
      overlayValue(router.history.location.state, ENTRY_KEY) !== undefined;
    rememberOpenedEntry(next);
    void navigate({
      to: ".",
      search: (previous) => previous,
      resetScroll: false,
      state: (previous) =>
        withOverlay({ ...previous, ...viewState }, ENTRY_KEY, next.id),
      replace: stale,
    });
  }

  function close() {
    if (closing.current) return;
    closing.current = true;
    if (isTopOverlay(router.history.location.state, ENTRY_KEY)) {
      router.history.back();
      return;
    }
    void navigate({
      to: ".",
      search: (previous) => previous,
      resetScroll: false,
      state: (previous) => withoutOverlay(previous, ENTRY_KEY),
      replace: true,
    });
  }

  const shown = entry ?? lastEntry;
  return {
    openEntry,
    reading: entry !== undefined,
    dialog:
      shown === undefined ? null : (
        <EntryDialog
          entry={shown}
          open={entry !== undefined}
          onClose={close}
          returnFocus={() =>
            document.querySelector<HTMLElement>(`[data-entry="${shown.id}"]`) ??
            fallbackFocus()
          }
        />
      ),
  };
}
