import "yet-another-react-lightbox/styles.css";
import { useLingui } from "@lingui/react/macro";
import { isDefinedError, ORPCError } from "@orpc/client";
import { useInfiniteQuery } from "@tanstack/react-query";
import { cn } from "cn";
import {
  CopyIcon,
  DownloadIcon,
  ExternalLinkIcon,
  InfoIcon,
  type LucideIcon,
  MessageSquareTextIcon,
  Share2Icon,
  XIcon,
  ZoomInIcon,
  ZoomOutIcon,
} from "lucide-react";
import {
  type RefObject,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import {
  type ContainerRect,
  type GenericSlide,
  ImageSlide,
  isImageSlide,
  Lightbox,
  type Slide,
  type SlideImage,
  type SlotStyles,
  useController,
  type ZoomRef,
} from "yet-another-react-lightbox";
import Zoom from "yet-another-react-lightbox/plugins/zoom";

import { Button, buttonVariants } from "@/components/ui/button";
import {
  attachmentDownloadUrl,
  attachmentThumbnailUrl,
  attachmentUrl,
  isServedInline,
} from "@/definitions/attachment.defn";
import type { MediaItemDto, MediaPageDto } from "@/definitions/media.defn";
import type { ThreadSummaryDto } from "@/definitions/thread.defn";
import {
  canCopyImage,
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
import { useMediaQuery } from "./useMediaQuery";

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

interface ZoomControl {
  canZoomIn: boolean;
  canZoomOut: boolean;
  zoomIn: () => void;
  zoomOut: () => void;
}

interface PdfPosition {
  id: string;
  page: number;
  pages: number;
}

export const MEDIA_VIEWER_PAGE_SIZE = 30;
const EDGE_DISTANCE = 3;
const FINE_POINTER_QUERY = "(pointer: fine)";
const NOTICE_MS = 5000;
const SHARE_PREFETCH_MAX_BYTES = 10 * 1024 * 1024;
const BAR_CLASS =
  "absolute inset-x-0 bg-media-bar text-foreground backdrop-blur-sm";

type Notice = { tone: "info" | "error"; text: string };

type PageParam =
  | { around: string }
  | { scope: MediaPageDto["scope"]; before: string }
  | { scope: MediaPageDto["scope"]; after: string };

const NO_LIST = {};

const lightboxStyles: SlotStyles = {
  root: {
    "--yarl__portal_zindex": 50,
    "--yarl__color_backdrop": "var(--background)",
    "--yarl__container_background_color": "var(--background)",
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

  const sizedSlides = new Map<string, SizedSlide>(
    items.flatMap((item) =>
      item.width === null || item.height === null
        ? []
        : [
            [
              attachmentUrl(item.id),
              {
                src: attachmentUrl(item.id),
                alt: item.name,
                width: item.width,
                height: item.height,
                thumbnail: attachmentThumbnailUrl(item.id),
              },
            ] as const,
          ],
    ),
  );
  const slides: Slide[] =
    found === -1
      ? [{ type: "chat-loading" }]
      : items.map((item): Slide => {
          const kind = previewKind(item);
          if (kind !== "image") return { type: "chat-file", item, kind };
          return (
            sizedSlides.get(attachmentUrl(item.id)) ?? {
              src: attachmentUrl(item.id),
              alt: item.name,
            }
          );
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
    <>
      <Lightbox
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
          buttonZoom: () => null,
          slide: ({ slide, offset, rect }) => {
            if (slide.type === "chat-loading") return null;
            if (slide.type === "chat-file") {
              const { item } = slide;
              return (
                <FileSlide
                  key={item.id}
                  item={item}
                  kind={slide.kind}
                  active={offset === 0}
                  shareable={canShareFile(item)}
                  shareBusy={actions.busy !== undefined}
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
            const sized = sizedSlides.get(slide.src);
            return sized === undefined ? undefined : (
              <ProgressiveSlide slide={sized} offset={offset} rect={rect} />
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
    </>
  );
}

const NO_LOADING_ICON = { iconLoading: () => null };

type SizedSlide = SlideImage & {
  width: number;
  height: number;
  thumbnail: string;
};

function ProgressiveSlide({
  slide,
  offset,
  rect,
}: {
  slide: SizedSlide;
  offset: number;
  rect: ContainerRect;
}) {
  const [settled, setSettled] = useState(false);
  const { width, height } = slide;
  const scale = Math.min(rect.width / width, rect.height / height, 1);
  const settle = () => {
    setSettled(true);
  };
  return (
    <>
      {!settled && (
        <img
          src={slide.thumbnail}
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
        render={NO_LOADING_ICON}
        onLoad={settle}
        onError={settle}
      />
    </>
  );
}

interface LoadError {
  text: string;
  retry?: () => void;
}

function ViewerButton({
  label,
  icon: Icon,
  onClick,
  disabled,
}: {
  label: string;
  icon: LucideIcon;
  onClick: () => void;
  disabled?: boolean;
}) {
  return (
    <Button
      type="button"
      variant="ghost"
      size="icon-adaptive"
      aria-label={label}
      title={label}
      disabled={disabled}
      onClick={onClick}
    >
      <Icon aria-hidden />
    </Button>
  );
}

function ViewerLink({
  label,
  icon: Icon,
  href,
  download,
}: {
  label: string;
  icon: LucideIcon;
  href: string;
  download?: string;
}) {
  return (
    <a
      href={href}
      aria-label={label}
      title={label}
      className={buttonVariants({ variant: "ghost", size: "icon-adaptive" })}
      {...(download === undefined
        ? { target: "_blank", rel: "noopener" }
        : { download })}
    >
      <Icon aria-hidden />
    </a>
  );
}

function stopSwipe(event: React.PointerEvent) {
  event.stopPropagation();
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

function useSilentCarousel(bar: RefObject<HTMLElement | null>) {
  useLayoutEffect(() => {
    bar.current
      ?.closest(".yarl__root")
      ?.querySelector(".yarl__carousel")
      ?.setAttribute("aria-live", "off");
  }, [bar]);
}

interface FileActions {
  busy: "share" | "copy" | undefined;
  notice: Notice | undefined;
  share: (file: MediaItemDto) => Promise<void>;
  copy: (file: MediaItemDto) => Promise<void>;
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

function ViewerControls({
  item,
  kind,
  position,
  total,
  zoom,
  pageLabel,
  actions,
  loadError,
  onInfo,
  onShowInChat,
}: {
  item: MediaItemDto | undefined;
  kind: PreviewKind | undefined;
  position: number | undefined;
  total: number;
  zoom: ZoomControl | undefined;
  pageLabel: string | undefined;
  actions: FileActions;
  loadError: LoadError | undefined;
  onInfo: () => void;
  onShowInChat: (item: MediaItemDto) => void;
}) {
  const { t } = useLingui();
  const { close } = useController();
  const native = useIsNativeApp();
  const finePointer = useMediaQuery(FINE_POINTER_QUERY);
  const { busy, notice, share, copy } = actions;
  const shareable = item !== undefined && canShareFile(item);
  const barRef = useRef<HTMLDivElement>(null);
  useSilentCarousel(barRef);

  return (
    <>
      <div
        ref={barRef}
        onPointerDown={stopSwipe}
        className={cn(
          BAR_CLASS,
          "top-0 flex flex-col gap-1 px-2 pt-[max(0.5rem,env(safe-area-inset-top))] pb-2",
        )}
      >
        <div className="flex items-center gap-2">
          <div className="min-w-0 flex-1 ps-2">
            <p role="status" className="text-sm font-medium">
              {position !== undefined && total > 0
                ? t`${position} of ${total}`
                : ""}
            </p>
            {item !== undefined && (
              <p className="truncate text-xs">{item.name}</p>
            )}
            {pageLabel !== undefined && (
              <p className="text-xs tabular-nums">{pageLabel}</p>
            )}
          </div>
          <div
            role="group"
            aria-label={t`File actions`}
            className="flex shrink-0 items-center"
          >
            {item !== undefined && (
              <>
                <ViewerLink
                  label={t`Download`}
                  icon={DownloadIcon}
                  href={attachmentDownloadUrl(item.id)}
                  download={item.name}
                />
                {shareable && (
                  <ViewerButton
                    label={t`Share`}
                    icon={Share2Icon}
                    disabled={busy !== undefined}
                    onClick={() => {
                      void share(item);
                    }}
                  />
                )}
                {kind === "image" && canCopyImage() && (
                  <ViewerButton
                    label={t`Copy image`}
                    icon={CopyIcon}
                    disabled={busy !== undefined}
                    onClick={() => {
                      void copy(item);
                    }}
                  />
                )}
                <ViewerButton
                  label={t`Show in chat`}
                  icon={MessageSquareTextIcon}
                  onClick={() => {
                    onShowInChat(item);
                  }}
                />
                {!native && finePointer && isServedInline(item.mediaType) && (
                  <ViewerLink
                    label={t`Open in new tab`}
                    icon={ExternalLinkIcon}
                    href={attachmentUrl(item.id)}
                  />
                )}
                <ViewerButton
                  label={t`Info`}
                  icon={InfoIcon}
                  onClick={onInfo}
                />
              </>
            )}
            {zoom !== undefined && (finePointer || kind === "pdf") && (
              <>
                <ViewerButton
                  label={t`Zoom out`}
                  icon={ZoomOutIcon}
                  disabled={!zoom.canZoomOut}
                  onClick={zoom.zoomOut}
                />
                <ViewerButton
                  label={t`Zoom in`}
                  icon={ZoomInIcon}
                  disabled={!zoom.canZoomIn}
                  onClick={zoom.zoomIn}
                />
              </>
            )}
            <ViewerButton
              label={t`Close viewer`}
              icon={XIcon}
              onClick={close}
            />
          </div>
        </div>
        <div aria-live="polite" className="ps-2 text-sm empty:hidden">
          {notice !== undefined && (
            <p
              className={
                notice.tone === "error"
                  ? "text-destructive-foreground"
                  : undefined
              }
            >
              {notice.text}
            </p>
          )}
        </div>
        {loadError !== undefined && (
          <div role="alert" className="flex items-center gap-2 ps-2 text-sm">
            <p className="text-destructive-foreground">{loadError.text}</p>
            {loadError.retry !== undefined && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={loadError.retry}
              >
                {t`Retry`}
              </Button>
            )}
          </div>
        )}
      </div>
      {item !== undefined && item.excerpt !== "" && (
        <Caption key={item.id} text={item.excerpt} />
      )}
    </>
  );
}

function Caption({ text }: { text: string }) {
  const [expanded, setExpanded] = useState(false);
  return (
    <div
      onPointerDown={stopSwipe}
      className={cn(
        BAR_CLASS,
        "bottom-0 px-2 pt-2 pb-[max(0.5rem,env(safe-area-inset-bottom))]",
      )}
    >
      <div className="mx-auto max-w-3xl">
        <Button
          type="button"
          variant="text"
          size="block"
          aria-expanded={expanded}
          onClick={() => {
            setExpanded((value) => !value);
          }}
        >
          <span className={expanded ? undefined : "line-clamp-2"}>{text}</span>
        </Button>
      </div>
    </div>
  );
}
