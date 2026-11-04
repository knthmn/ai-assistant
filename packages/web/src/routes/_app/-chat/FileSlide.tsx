import { useLingui } from "@lingui/react";
import { Trans } from "@lingui/react/macro";
import { cn } from "cn";
import { DownloadIcon, Share2Icon } from "lucide-react";
import { useEffect, useRef } from "react";

import { AudioPlayer, VideoPlayer } from "@/components/MediaPlayer";
import { Button, buttonVariants } from "@/components/ui/button";
import {
  attachmentDownloadUrl,
  attachmentUrl,
} from "@/definitions/attachment.defn";
import type { MediaItemDto } from "@/definitions/media.defn";
import { formatFileSize } from "@/lib/formatFileSize";

import { FileKindIcon } from "./FileKindIcon";
import { PdfSlide, type PdfView } from "./PdfSlide";
import type { PreviewKind } from "./previewKind";
import { SLIDE_INSET_CLASS } from "./slideLayout";
import { TextSlide } from "./TextSlide";
const CONTROLS_HEIGHT_PX = 56;

export interface FileSlideProps {
  item: MediaItemDto;
  kind: Exclude<PreviewKind, "image">;
  active: boolean;
  shareable: boolean;
  shareBusy: boolean;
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
      return <OtherSlide {...props} />;
  }
}

function VideoSlide({ item, active }: { item: MediaItemDto; active: boolean }) {
  const ref = usePauseWhenInactive<HTMLVideoElement>(active);
  return (
    <div
      className={cn(
        "flex size-full items-center justify-center px-2",
        SLIDE_INSET_CLASS,
      )}
    >
      <VideoPlayer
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
        "flex size-full items-center justify-center px-4",
        SLIDE_INSET_CLASS,
      )}
    >
      <div className="flex w-full max-w-md flex-col items-center gap-4 rounded-2xl bg-card p-6 text-center shadow-md">
        <FileKindIcon
          mediaType={item.mediaType}
          name={item.name}
          className="size-12 text-muted-foreground"
        />
        <div className="flex max-w-full min-w-0 flex-col gap-1">
          <p className="font-medium break-words">{item.name}</p>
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
  return (
    <FileCard item={item}>
      <AudioPlayer
        ref={ref}
        src={attachmentUrl(item.id)}
        label={item.name}
        onPointerDown={stopNearControls}
        onKeyDown={stopMediaKeys}
        className="w-full"
      />
    </FileCard>
  );
}

function OtherSlide({ item, shareable, shareBusy, onShare }: FileSlideProps) {
  return (
    <FileCard item={item}>
      <p className="text-sm text-muted-foreground">
        <Trans>This file has no preview.</Trans>
      </p>
      <div className="flex flex-wrap justify-center gap-2">
        <a
          href={attachmentDownloadUrl(item.id)}
          download={item.name}
          className={buttonVariants({ variant: "default" })}
        >
          <DownloadIcon aria-hidden />
          <Trans>Download file</Trans>
        </a>
        {shareable && (
          <Button
            type="button"
            variant="outline"
            disabled={shareBusy}
            onClick={() => {
              onShare(item);
            }}
          >
            <Share2Icon aria-hidden />
            <Trans>Share file</Trans>
          </Button>
        )}
      </div>
    </FileCard>
  );
}
