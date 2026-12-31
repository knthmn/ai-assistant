import "yet-another-react-lightbox/styles.css";
import { useLingui } from "@lingui/react/macro";
import { isDefinedError, ORPCError } from "@orpc/client";
import { useInfiniteQuery } from "@tanstack/react-query";

import "./mediaViewer.css";
import { useEffect, useRef, useState } from "react";
import {
  type ContainerRect,
  type GenericSlide,
  ImageSlide,
  isImageSlide,
  Lightbox,
  type Slide,
  type SlideImage,
  type SlotStyles,
  type ZoomRef,
} from "yet-another-react-lightbox";
import Zoom from "yet-another-react-lightbox/plugins/zoom";

import {
  attachmentThumbnailUrl,
  attachmentUrl,
} from "@/definitions/attachment.defn";
import type { MediaItemDto, MediaPageDto } from "@/definitions/media.defn";
import type { ThreadSummaryDto } from "@/definitions/thread.defn";
import {
  canShareFile,
  copyImage,
  isShareCancel,
  isUserActivationError,
  loadShareFile,
  shareFile,
  shareLoadedFile,
} from "@/lib/fileActions";
import { useIsNativeApp } from "@/lib/nativeApp";
import { client } from "@/lib/orpc";

import { FileSlide } from "./FileSlide";
import type { MediaViewerList } from "./mediaBrowser";
import { MediaInfoDialog } from "./MediaInfoDialog";
import type { MediaViewerControls } from "./mediaViewerControls";
import {
  clampPdfZoom,
  PDF_ZOOM_MAX,
  PDF_ZOOM_MIN,
  PDF_ZOOM_STEP,
} from "./PdfSlide";
import { type PreviewKind, previewKind } from "./previewKind";
import { FileBusyContext, SlideState } from "./SlideState";
import {
  ViewerControls,
  type FileActions,
  type LoadError,
  type ZoomControl,
} from "./ViewerControls";

declare module "yet-another-react-lightbox" {
  interface SlideTypes {
    "chat-file": ChatFileSlide;
    "chat-loading": ChatLoadingSlide;
  }
}

interface ChatFileSlide extends GenericSlide {
  type: "chat-file";
  item: MediaItemDto;
  kind: Exclude<PreviewKind, "image">;
}

interface ChatLoadingSlide extends GenericSlide {
  type: "chat-loading";
}

interface PdfPosition {
  id: string;
  page: number;
  pages: number;
}

export const MEDIA_VIEWER_PAGE_SIZE = 30;
const EDGE_DISTANCE = 3;

const NOTICE_MS = 5000;
const SHARE_PREFETCH_MAX_BYTES = 10 * 1024 * 1024;
type Notice = NonNullable<FileActions["notice"]>;

type PageParam =
  | { around: string }
  | { scope: MediaPageDto["scope"]; before: string }
  | { scope: MediaPageDto["scope"]; after: string };

const NO_LIST = {};

const lightboxStyles: SlotStyles = {
  root: {
    "--yarl__portal_zindex": 50,
    "--yarl__color_backdrop": "var(--viewer)",
    "--yarl__container_background_color": "var(--viewer)",
    "--yarl__color_button": "var(--foreground)",
    "--yarl__color_button_active": "var(--foreground)",
    "--yarl__color_button_disabled": "var(--muted-foreground)",
    "--yarl__button_filter": "none",
    "--yarl__slide_icon_loading_color": "var(--muted-foreground)",
    "--yarl__slide_icon_error_color": "var(--destructive)",
  },
};

function useMediaPages(anchor: string, list: MediaViewerList | undefined) {
  return useInfiniteQuery({
    queryKey: ["chat", "media", "viewer", anchor, list ?? NO_LIST],
    queryFn: ({ pageParam }: { pageParam: PageParam }) =>
      client.chat.media({
        limit: MEDIA_VIEWER_PAGE_SIZE,
        ...list,
        ...pageParam,
      }),
    initialPageParam: { around: anchor },
    getNextPageParam: (page): PageParam | undefined => {
      const last = page.items.at(-1);
      return last !== undefined && page.offset + page.items.length < page.total
        ? { scope: page.scope, after: last.id }
        : undefined;
    },
    getPreviousPageParam: (page): PageParam | undefined => {
      const first = page.items[0];
      return first !== undefined && page.offset > 0
        ? { scope: page.scope, before: first.id }
        : undefined;
    },
    staleTime: Number.POSITIVE_INFINITY,
    gcTime: 0,
    retry: false,
    refetchOnWindowFocus: false,
  });
}

function isNotFound(error: unknown): boolean {
  return (
    error instanceof ORPCError &&
    isDefinedError(error) &&
    error.code === "ATTACHMENT_NOT_FOUND"
  );
}

export function MediaLightbox({
  mediaId,
  list,
  controls,
  threads,
}: {
  mediaId: string;
  list?: MediaViewerList | undefined;
  controls: MediaViewerControls;
  threads: readonly ThreadSummaryDto[];
}) {
  const { t } = useLingui();
  const [anchor, setAnchor] = useState(mediaId);
  const pages = useMediaPages(anchor, list);
  const items = pages.data?.pages.flatMap((page) => page.items) ?? [];
  const found = items.findIndex((item) => item.id === mediaId);
  const index = Math.max(found, 0);
  const current = items[found];
  const offset = pages.data?.pages[0]?.offset ?? 0;
  const total = pages.data?.pages.at(-1)?.total ?? 0;
  const [measured, setMeasured] = useState<
    Record<string, { width: number; height: number }>
  >({});
  const [infoOpen, setInfoOpen] = useState(false);
  const [zoom, setZoom] = useState({ level: 1, max: Number.POSITIVE_INFINITY });
  const [pdfZoom, setPdfZoom] = useState<{ id: string; scale: number }>();
  const [pdfPosition, setPdfPosition] = useState<PdfPosition>();
  const zoomRef = useRef<ZoomRef>(null);
  const closing = useRef(false);
  const actions = useFileActions(current);
  const currentKind = current === undefined ? undefined : previewKind(current);
  const pdfScale = (id: string) => (pdfZoom?.id === id ? pdfZoom.scale : 1);

  if (pages.data !== undefined && found === -1 && anchor !== mediaId) {
    setAnchor(mediaId);
  }

  const {
    hasNextPage,
    hasPreviousPage,
    isFetchingNextPage,
    isFetchingPreviousPage,
    isFetchNextPageError,
    isFetchPreviousPageError,
    fetchNextPage,
    fetchPreviousPage,
    refetch,
  } = pages;
  useEffect(() => {
    if (found === -1) return;
    if (
      found >= items.length - EDGE_DISTANCE &&
      hasNextPage &&
      !isFetchingNextPage &&
      !isFetchNextPageError
    ) {
      void fetchNextPage();
    }
    if (
      found < EDGE_DISTANCE &&
      hasPreviousPage &&
      !isFetchingPreviousPage &&
      !isFetchPreviousPageError
    ) {
      void fetchPreviousPage();
    }
  }, [
    found,
    items.length,
    hasNextPage,
    hasPreviousPage,
    isFetchingNextPage,
    isFetchingPreviousPage,
    isFetchNextPageError,
    isFetchPreviousPageError,
    fetchNextPage,
    fetchPreviousPage,
  ]);

  const loadError: LoadError | undefined = !pages.isError
    ? undefined
    : isNotFound(pages.error)
      ? { text: t`This file is not in the chat.` }
      : {
          text: t`Could not load the files.`,
          retry: () => {
            if (isFetchNextPageError) void fetchNextPage();
            else if (isFetchPreviousPageError) void fetchPreviousPage();
            else void refetch();
          },
        };

  const images = new Map<string, MediaItemDto>();
  const slides: Slide[] =
    found === -1
      ? [{ type: "chat-loading" }]
      : items.map((item): Slide => {
          const kind = previewKind(item);
          if (kind !== "image") return { type: "chat-file", item, kind };
          const src = attachmentUrl(item.id);
          images.set(src, item);
          const { width, height } = item;
          return {
            src,
            alt: item.name,
            ...(width === null || height === null
              ? measured[item.id]
              : { width, height }),
          };
        });
  const zoomControl: ZoomControl | undefined =
    currentKind === "image"
      ? {
          canZoomIn: zoom.level < zoom.max,
          canZoomOut: zoom.level > 1,
          zoomIn: () => {
            zoomRef.current?.zoomIn();
          },
          zoomOut: () => {
            zoomRef.current?.zoomOut();
          },
        }
      : currentKind === "pdf" && current !== undefined
        ? {
            canZoomIn: pdfScale(current.id) < PDF_ZOOM_MAX,
            canZoomOut: pdfScale(current.id) > PDF_ZOOM_MIN,
            zoomIn: () => {
              setPdfZoom({
                id: current.id,
                scale: clampPdfZoom(pdfScale(current.id) * PDF_ZOOM_STEP),
              });
            },
            zoomOut: () => {
              setPdfZoom({
                id: current.id,
                scale: clampPdfZoom(pdfScale(current.id) / PDF_ZOOM_STEP),
              });
            },
          }
        : undefined;
  const pdfPage = pdfPosition?.page ?? 1;
  const pdfPages = pdfPosition?.pages ?? 1;
  const pageLabel =
    currentKind === "pdf" && pdfPosition?.id === current?.id
      ? t`Page ${pdfPage} of ${pdfPages}`
      : undefined;
  function close() {
    if (closing.current) return;
    closing.current = true;
    controls.close();
  }

  return (
    <FileBusyContext value={actions.busy !== undefined}>
      <Lightbox
        className="media-viewer"
        open
        close={close}
        index={index}
        slides={slides}
        plugins={[Zoom]}
        carousel={{ finite: true, preload: 2 }}
        controller={{ closeOnPullDown: true }}
        animation={{ fade: 0, swipe: 250 }}
        styles={lightboxStyles}
        toolbar={{ buttons: [] }}
        zoom={{ ref: zoomRef, maxZoomPixelRatio: 2 }}
        labels={{
          Previous: t`Previous file`,
          Next: t`Next file`,
          Close: t`Close viewer`,
          Lightbox: t`Media viewer`,
          Carousel: t`carousel`,
          "Photo gallery": t`Files`,
          Slide: t`file`,
          "{index} of {total}": current?.name ?? t`File`,
          "Zoom in": t`Zoom in`,
          "Zoom out": t`Zoom out`,
        }}
        on={{
          view: ({ index: viewed }) => {
            const item = items[viewed];
            if (item !== undefined && item.id !== mediaId) {
              controls.step(item.id);
            }
          },
          zoom: ({ zoom: level }) => {
            setZoom({
              level,
              max: zoomRef.current?.maxZoom ?? Number.POSITIVE_INFINITY,
            });
          },
        }}
        render={{
          buttonNext: () => null,
          buttonPrev: () => null,
          buttonZoom: () => null,
          slide: ({ slide, offset, rect }) => {
            if (slide.type === "chat-loading")
              return loadError === undefined ? (
                <p className="text-sm text-muted-foreground">{t`Loading…`}</p>
              ) : null;
            if (slide.type === "chat-file") {
              const { item } = slide;
              return (
                <FileSlide
                  key={item.id}
                  item={item}
                  kind={slide.kind}
                  active={offset === 0}
                  shareable={canShareFile(item)}
                  onShare={(file) => {
                    void actions.share(file);
                  }}
                  pdf={{
                    scale: pdfScale(item.id),
                    onScale: (scale) => {
                      setPdfZoom({ id: item.id, scale });
                    },
                    onPage: (page, pages) => {
                      setPdfPosition({ id: item.id, page, pages });
                    },
                  }}
                />
              );
            }
            if (!isImageSlide(slide)) return undefined;
            const file = images.get(slide.src);
            return file === undefined ? undefined : (
              <ProgressiveSlide
                key={file.id}
                item={file}
                slide={slide}
                offset={offset}
                rect={rect}
                onMeasure={(width, height) => {
                  setMeasured((previous) => ({
                    ...previous,
                    [file.id]: { width, height },
                  }));
                }}
              />
            );
          },
          controls: () => (
            <ViewerControls
              item={current}
              kind={currentKind}
              position={found === -1 ? undefined : offset + found + 1}
              total={total}
              zoom={zoomControl}
              pageLabel={pageLabel}
              scale={
                currentKind === "pdf" && current !== undefined
                  ? pdfScale(current.id)
                  : zoom.level
              }
              actions={actions}
              loadError={loadError}
              onInfo={() => {
                setInfoOpen(true);
              }}
              onShowInChat={(item) => {
                closing.current = true;
                controls.showInChat(item);
              }}
            />
          ),
        }}
      />
      <MediaInfoDialog
        file={current}
        open={infoOpen}
        threads={threads}
        onClose={() => {
          setInfoOpen(false);
        }}
      />
    </FileBusyContext>
  );
}

const NO_LOADING_ICON = { iconLoading: () => null };

function ProgressiveSlide({
  item,
  slide,
  offset,
  rect,
  onMeasure,
}: {
  item: MediaItemDto;
  slide: SlideImage;
  offset: number;
  rect: ContainerRect;
  onMeasure: (width: number, height: number) => void;
}) {
  const { t } = useLingui();
  const [state, setState] = useState<"loading" | "ready" | "failed">("loading");
  if (state === "failed")
    return (
      <SlideState
        item={item}
        text={t`Could not load the image.`}
        retry={() => {
          setState("loading");
        }}
      />
    );
  const { width, height } = item;
  const scale =
    width === null || height === null
      ? undefined
      : Math.min(rect.width / width, rect.height / height, 1);
  return (
    <>
      {state === "loading" &&
        width !== null &&
        height !== null &&
        scale !== undefined && (
          <img
            src={attachmentThumbnailUrl(item.id)}
            alt=""
            aria-hidden
            draggable={false}
            className="absolute"
            style={{ width: width * scale, height: height * scale }}
          />
        )}
      <ImageSlide
        slide={slide}
        offset={offset}
        rect={rect}
        render={scale === undefined ? {} : NO_LOADING_ICON}
        onLoad={(image) => {
          if (
            (slide.width === undefined || slide.height === undefined) &&
            image.naturalWidth > 0 &&
            image.naturalHeight > 0
          ) {
            onMeasure(image.naturalWidth, image.naturalHeight);
          }
          setState("ready");
        }}
        onError={() => {
          setState("failed");
        }}
      />
    </>
  );
}
function sharedFileOf(item: MediaItemDto) {
  return {
    url: attachmentUrl(item.id),
    name: item.name,
    mediaType: item.mediaType,
  };
}

function usePreparedShareFile(
  item: MediaItemDto | undefined,
  enabled: boolean,
) {
  const [prepared, setPrepared] = useState<{ id: string; file: File }>();
  useEffect(() => {
    if (
      !enabled ||
      item === undefined ||
      item.size > SHARE_PREFETCH_MAX_BYTES
    ) {
      return;
    }
    const controller = new AbortController();
    loadShareFile(sharedFileOf(item), controller.signal).then(
      (file) => {
        setPrepared({ id: item.id, file });
      },
      () => undefined,
    );
    return () => {
      controller.abort();
    };
  }, [enabled, item]);
  return [
    prepared !== undefined && prepared.id === item?.id
      ? prepared.file
      : undefined,
    setPrepared,
  ] as const;
}

function useNotice() {
  const [notice, setNotice] = useState<Notice>();
  useEffect(() => {
    if (notice === undefined) return;
    const timer = window.setTimeout(() => {
      setNotice(undefined);
    }, NOTICE_MS);
    return () => {
      window.clearTimeout(timer);
    };
  }, [notice]);
  return [notice, setNotice] as const;
}

function useFileActions(item: MediaItemDto | undefined): FileActions {
  const { t } = useLingui();
  const native = useIsNativeApp();
  const [busy, setBusy] = useState<"share" | "copy">();
  const [notice, setNotice] = useNotice();
  const shareable = item !== undefined && canShareFile(item);
  const [prepared, setPrepared] = usePreparedShareFile(
    item,
    shareable && !native,
  );

  async function share(file: MediaItemDto) {
    setBusy("share");
    try {
      if (native) {
        await shareFile(sharedFileOf(file));
      } else if (prepared !== undefined) {
        await shareLoadedFile(prepared);
      } else {
        const loaded = await loadShareFile(sharedFileOf(file));
        setPrepared({ id: file.id, file: loaded });
        await shareLoadedFile(loaded);
      }
    } catch (error) {
      if (isUserActivationError(error)) {
        setNotice({
          tone: "info",
          text: t`The file is ready. Select Share again.`,
        });
      } else if (!isShareCancel(error)) {
        setNotice({ tone: "error", text: t`Could not share the file.` });
      }
    } finally {
      setBusy(undefined);
    }
  }

  async function copy(file: MediaItemDto) {
    setBusy("copy");
    try {
      await copyImage(attachmentUrl(file.id));
      setNotice({ tone: "info", text: t`Image copied.` });
    } catch {
      setNotice({ tone: "error", text: t`Could not copy the image.` });
    } finally {
      setBusy(undefined);
    }
  }

  return { busy, notice, share, copy };
}
