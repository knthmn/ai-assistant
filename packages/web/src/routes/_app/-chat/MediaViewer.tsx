import { lazy, Suspense } from "react";

import type { ThreadSummaryDto } from "@/definitions/thread.defn";

import type { MediaViewerList } from "./mediaBrowser";
import type { MediaViewerControls } from "./mediaViewerControls";

const MediaLightbox = lazy(async () => ({
  default: (await import("./MediaLightbox")).MediaLightbox,
}));

export function MediaViewer({
  mediaId,
  list,
  controls,
  threads,
}: {
  mediaId: string | undefined;
  list?: MediaViewerList | undefined;
  controls: MediaViewerControls;
  threads: readonly ThreadSummaryDto[];
}) {
  if (mediaId === undefined) return null;
  return (
    <Suspense fallback={null}>
      <MediaLightbox
        mediaId={mediaId}
        list={list}
        controls={controls}
        threads={threads}
      />
    </Suspense>
  );
}
