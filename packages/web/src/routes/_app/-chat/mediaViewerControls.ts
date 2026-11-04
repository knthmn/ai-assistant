import {
  type HistoryState,
  useNavigate,
  useRouter,
} from "@tanstack/react-router";
import { createContext, use, useMemo } from "react";

import type { AttachmentKind } from "@/definitions/attachment.defn";
import { threadRefOf } from "@/definitions/thread.defn";

import { threadLocation } from "./chatView";

export const MEDIA_VIEWER_KINDS: readonly AttachmentKind[] = ["image"];

const OPENED_KEY = "mediaViewer";

export interface MediaViewerControls {
  open: (attachmentId: string) => void;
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
): T & { media?: string } {
  const { media: _media, ...rest } = search as T & { media?: string };
  return (media === undefined ? rest : { ...rest, media }) as T & {
    media?: string;
  };
}

export function useMediaViewerControls(): MediaViewerControls {
  const navigate = useNavigate();
  const router = useRouter();
  return useMemo(
    () => ({
      open: (attachmentId) => {
        void navigate({
          to: ".",
          search: (previous) => withMedia(previous, attachmentId),
          state: markOpened,
        });
      },
      step: (attachmentId) => {
        const opened = openedByViewer(router.state.location.state);
        void navigate({
          to: ".",
          search: (previous) => withMedia(previous, attachmentId),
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
  ((attachmentId: string) => void) | undefined
>(undefined);

export function useOpenMedia() {
  return use(MediaViewerContext);
}
