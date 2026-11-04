import { lazy, Suspense } from "react";

import type { ThreadSummaryDto } from "@/definitions/thread.defn";

import type { MediaViewerControls } from "./mediaViewerControls";

const MediaLightbox = lazy(async () => ({
  default: (await import("./MediaLightbox")).MediaLightbox,
}));

export function MediaViewer({
  mediaId,
  controls,
  threads,
}: {
  mediaId: string | undefined;
  controls: MediaViewerControls;
  threads: readonly ThreadSummaryDto[];
}) {
  if (mediaId === undefined) return null;
  return (
    <Suspense fallback={null}>
      <MediaLightbox mediaId={mediaId} controls={controls} threads={threads} />
    </Suspense>
  );
}
