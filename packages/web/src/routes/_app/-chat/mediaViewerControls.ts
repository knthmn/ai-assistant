import {
  type HistoryState,
  useNavigate,
  useRouter,
} from "@tanstack/react-router";
import { createContext, use, useMemo } from "react";

import { threadRefOf } from "@/definitions/thread.defn";

import { threadLocation } from "./chatView";

const OPENED_KEY = "mediaViewer";

export const MEDIA_FROM_LIST = "list";

type MediaSearch = { media?: string; mediaFrom?: typeof MEDIA_FROM_LIST };

export interface MediaOpenOptions {
  fromList?: boolean;
}

export interface MediaViewerControls {
  open: (attachmentId: string, options?: MediaOpenOptions) => void;
  step: (attachmentId: string) => void;
  close: () => void;
  showInChat: (target: { messageId: string; threadId: string | null }) => void;
}

function openedByViewer(state: HistoryState): boolean {
  return (state as Record<string, unknown>)[OPENED_KEY] === true;
}

function markOpened(state: HistoryState): HistoryState {
  const next: Record<string, unknown> = { ...state, [OPENED_KEY]: true };
  return next;
}

function withMedia<T extends object>(
  search: T,
  media: string | undefined,
  fromList = false,
): T & MediaSearch {
  const {
    media: _media,
    mediaFrom: _mediaFrom,
    ...rest
  } = search as T & MediaSearch;
  return (
    media === undefined
      ? rest
      : {
          ...rest,
          media,
          ...(fromList ? { mediaFrom: MEDIA_FROM_LIST } : {}),
        }
  ) as T & MediaSearch;
}

export function useMediaViewerControls(): MediaViewerControls {
  const navigate = useNavigate();
  const router = useRouter();
  return useMemo(
    () => ({
      open: (attachmentId, options) => {
        void navigate({
          to: ".",
          search: (previous) =>
            withMedia(previous, attachmentId, options?.fromList === true),
          state: markOpened,
        });
      },
      step: (attachmentId) => {
        const opened = openedByViewer(router.state.location.state);
        void navigate({
          to: ".",
          search: (previous) =>
            withMedia(
              previous,
              attachmentId,
              (previous as MediaSearch).mediaFrom === MEDIA_FROM_LIST,
            ),
          state: (previous) => (opened ? markOpened(previous) : previous),
          replace: true,
        });
      },
      close: () => {
        if (openedByViewer(router.state.location.state)) {
          router.history.back();
          return;
        }
        void navigate({
          to: ".",
          search: (previous) => withMedia(previous, undefined),
          replace: true,
        });
      },
      showInChat: ({ messageId, threadId }) => {
        void navigate({
          ...threadLocation(threadRefOf(threadId), messageId),
          replace: true,
        });
      },
    }),
    [navigate, router],
  );
}

export const MediaViewerContext = createContext<
  MediaViewerControls["open"] | undefined
>(undefined);

export function useOpenMedia() {
  return use(MediaViewerContext);
}
