import { useLingui } from "@lingui/react/macro";
import { cn } from "cn";
import { useEffect, useRef, useState } from "react";

import { AudioPlayer, VideoPlayer } from "@/components/MediaPlayer";
import { attachmentUrl } from "@/definitions/attachment.defn";
import type { MediaItemDto } from "@/definitions/media.defn";
import { formatFileSize } from "@/lib/formatFileSize";

import { FileKindIcon } from "./FileKindIcon";
import { PdfSlide, type PdfView } from "./PdfSlide";
import type { PreviewKind } from "./previewKind";
import { SLIDE_INSET_CLASS } from "./slideLayout";
import { SlideState } from "./SlideState";
import { TextSlide } from "./TextSlide";
const CONTROLS_HEIGHT_PX = 56;

export interface FileSlideProps {
  item: MediaItemDto;
  kind: Exclude<PreviewKind, "image">;
  active: boolean;
  shareable: boolean;

  onShare: (item: MediaItemDto) => void;
  pdf: PdfView;
}

function stopMediaKeys(event: React.KeyboardEvent) {
  if (event.key !== "Escape") event.stopPropagation();
}

function stopNearControls(event: React.PointerEvent<HTMLMediaElement>) {
  const rect = event.currentTarget.getBoundingClientRect();
  if (
    event.pointerType === "mouse" ||
    rect.bottom - event.clientY < CONTROLS_HEIGHT_PX
  ) {
    event.stopPropagation();
  }
}

function usePauseWhenInactive<T extends HTMLMediaElement>(active: boolean) {
  const ref = useRef<T>(null);
  useEffect(() => {
    if (!active) ref.current?.pause();
  }, [active]);
  return ref;
}

export function FileSlide(props: FileSlideProps) {
  const { t } = useLingui();
  switch (props.kind) {
    case "video":
      return <VideoSlide item={props.item} active={props.active} />;
    case "audio":
      return <AudioSlide item={props.item} active={props.active} />;
    case "pdf":
      return (
        <PdfSlide item={props.item} active={props.active} {...props.pdf} />
      );
    case "text":
      return <TextSlide item={props.item} active={props.active} />;
    case "other":
      return (
        <SlideState
          item={props.item}
          text={t`No preview for this type of file.`}
          {...(props.shareable ? { share: props.onShare } : {})}
        />
      );
  }
}

function VideoSlide({ item, active }: { item: MediaItemDto; active: boolean }) {
  const ref = usePauseWhenInactive<HTMLVideoElement>(active);
  const { t } = useLingui();
  const [failed, setFailed] = useState(false);
  if (failed)
    return (
      <SlideState
        item={item}
        text={t`Could not play the video.`}
        retry={() => {
          setFailed(false);
        }}
      />
    );
  return (
    <div
      className={cn(
        "flex size-full items-center justify-center px-2",
        SLIDE_INSET_CLASS,
      )}
    >
      <VideoPlayer
        onError={() => {
          setFailed(true);
        }}
        ref={ref}
        src={attachmentUrl(item.id)}
        label={item.name}
        onPointerDown={stopNearControls}
        onKeyDown={stopMediaKeys}
        className="max-h-full max-w-full"
      />
    </div>
  );
}

function FileCard({
  item,
  children,
}: {
  item: MediaItemDto;
  children: React.ReactNode;
}) {
  const { i18n } = useLingui();
  return (
    <div
      className={cn(
        "flex size-full items-center touch-pan-y overflow-y-auto px-4",
        SLIDE_INSET_CLASS,
      )}
    >
      <div className="m-auto flex w-full max-w-md flex-col items-center gap-4 rounded-lg border bg-background p-6 text-center">
        <FileKindIcon
          mediaType={item.mediaType}
          name={item.name}
          className="size-12 text-muted-foreground"
        />
        <div className="flex max-w-full min-w-0 flex-col gap-1">
          <p className="font-medium wrap-anywhere">{item.name}</p>
          <p className="text-sm text-muted-foreground">
            {formatFileSize(item.size, i18n.locale)}
          </p>
        </div>
        {children}
      </div>
    </div>
  );
}

function AudioSlide({ item, active }: { item: MediaItemDto; active: boolean }) {
  const ref = usePauseWhenInactive<HTMLAudioElement>(active);
  const { t } = useLingui();
  const [failed, setFailed] = useState(false);
  if (failed)
    return (
      <SlideState
        item={item}
        text={t`Could not play the audio file.`}
        retry={() => {
          setFailed(false);
        }}
      />
    );
  return (
    <FileCard item={item}>
      <AudioPlayer
        onError={() => {
          setFailed(true);
        }}
        ref={ref}
        src={attachmentUrl(item.id)}
        label={item.name}
        onPointerDown={stopNearControls}
        onKeyDown={stopMediaKeys}
        className="w-full dark:scheme-dark"
      />
    </FileCard>
  );
}
