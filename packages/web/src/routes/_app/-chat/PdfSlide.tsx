import { Trans, useLingui } from "@lingui/react/macro";
import { cn } from "cn";
import {
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import {
  EVENT_ON_KEY_DOWN,
  EVENT_ON_WHEEL,
  useController,
} from "yet-another-react-lightbox";

import { attachmentUrl } from "@/definitions/attachment.defn";
import type { MediaItemDto } from "@/definitions/media.defn";

import { WIDE_SCREEN_QUERY } from "../-frame/breakpoints";
import type { PdfDocument, PdfPageSize } from "./pdfDocument";
import { SLIDE_INSET_CLASS } from "./slideLayout";
import { SlideState } from "./SlideState";
import { useMediaQuery } from "./useMediaQuery";

export const PDF_ZOOM_MIN = 0.5;
export const PDF_ZOOM_MAX = 4;
export const PDF_ZOOM_STEP = 1.25;
const FIT_MAX_WIDTH = 960;
const FIT_FALLBACK_WIDTH = 800;
const PAGE_GUTTER_PX = 24;
const MAX_CANVAS_PIXELS = 8_388_608;

export function clampPdfZoom(value: number): number {
  return Math.min(PDF_ZOOM_MAX, Math.max(PDF_ZOOM_MIN, value));
}

export interface PdfView {
  scale: number;
  onScale: (scale: number) => void;
  onPage: (page: number, pages: number) => void;
}

type PdfState =
  | { key: string; document: PdfDocument }
  | { key: string; error: true };

async function loadPdf(id: string, signal: AbortSignal): Promise<PdfDocument> {
  const response = await fetch(attachmentUrl(id), {
    credentials: "same-origin",
    signal,
  });
  if (!response.ok) {
    throw new Error(`Could not load the file (${String(response.status)})`);
  }
  const data = await response.arrayBuffer();
  const { openPdf } = await import("./pdfDocument");
  return openPdf(data);
}

function usePdfDocument(id: string, started: boolean) {
  const [state, setState] = useState<PdfState>();
  const [attempt, setAttempt] = useState(0);
  const key = `${id}:${String(attempt)}`;
  useEffect(() => {
    if (!started) return;
    const controller = new AbortController();
    let opened: PdfDocument | undefined;
    loadPdf(id, controller.signal).then(
      (document) => {
        if (controller.signal.aborted) {
          document.destroy();
          return;
        }
        opened = document;
        setState({ key, document });
      },
      () => {
        if (!controller.signal.aborted) setState({ key, error: true });
      },
    );
    return () => {
      controller.abort();
      opened?.destroy();
    };
  }, [id, key, started]);
  const current = state?.key === key ? state : undefined;
  return {
    document:
      current !== undefined && "document" in current
        ? current.document
        : undefined,
    failed: current !== undefined && "error" in current,
    retry: () => {
      setAttempt((value) => value + 1);
    },
  };
}

function subscribeRatio(onChange: () => void) {
  const list = window.matchMedia(
    `(resolution: ${String(window.devicePixelRatio)}dppx)`,
  );
  list.addEventListener("change", onChange);
  return () => {
    list.removeEventListener("change", onChange);
  };
}

function useDevicePixelRatio(): number {
  return useSyncExternalStore(
    subscribeRatio,
    () => window.devicePixelRatio || 1,
    () => 1,
  );
}

function useWidth(ref: React.RefObject<HTMLElement | null>): number {
  const [width, setWidth] = useState(0);
  useLayoutEffect(() => {
    const element = ref.current;
    if (element === null) return;
    setWidth(element.clientWidth);
    const observer = new ResizeObserver(() => {
      setWidth(element.clientWidth);
    });
    observer.observe(element);
    return () => {
      observer.disconnect();
    };
  }, [ref]);
  return width;
}

function useVisiblePages(
  container: React.RefObject<HTMLElement | null>,
  count: number,
): ReadonlySet<number> {
  const [visible, setVisible] = useState<ReadonlySet<number>>(() => new Set());
  useEffect(() => {
    const root = container.current;
    if (root === null || count === 0) return;
    const pages = root.querySelectorAll<HTMLElement>("[data-pdf-page]");
    if (typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver(
      (entries) => {
        setVisible((previous) => {
          const next = new Set(previous);
          for (const entry of entries) {
            const index = Number(
              (entry.target as HTMLElement).dataset["pdfPage"],
            );
            if (entry.isIntersecting) next.add(index);
            else next.delete(index);
          }
          return next;
        });
      },
      { root, rootMargin: "100% 0px" },
    );
    for (const page of pages) observer.observe(page);
    return () => {
      observer.disconnect();
    };
  }, [container, count]);
  return typeof IntersectionObserver === "undefined"
    ? new Set(Array.from({ length: count }, (_, index) => index))
    : visible;
}

function usePinchZoom(
  scroller: React.RefObject<HTMLElement | null>,
  scale: number,
  onScale: (scale: number) => void,
) {
  const content = useRef<HTMLDivElement>(null);
  const commit = useEffectEvent((ratio: number) => {
    onScale(clampPdfZoom(scale * ratio));
  });
  const limit = useEffectEvent(
    (ratio: number) => clampPdfZoom(scale * ratio) / scale,
  );
  useEffect(() => {
    const element = scroller.current;
    if (element === null) return;
    const pointers = new Map<number, { x: number; y: number }>();
    let start: number | undefined;
    let ratio = 1;
    const distance = () => {
      const [a, b] = [...pointers.values()];
      return a === undefined || b === undefined
        ? 0
        : Math.hypot(a.x - b.x, a.y - b.y);
    };
    const down = (event: PointerEvent) => {
      if (event.pointerType === "mouse") {
        event.stopPropagation();
        return;
      }
      if (event.pointerType !== "touch") return;
      pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
      if (pointers.size === 2) {
        start = distance();
        event.stopPropagation();
      }
    };
    const move = (event: PointerEvent) => {
      if (!pointers.has(event.pointerId)) return;
      pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
      if (start === undefined || start === 0) return;
      event.stopPropagation();
      ratio = limit(distance() / start);
      if (content.current !== null) {
        content.current.style.transform = `scale(${String(ratio)})`;
      }
    };
    const end = (event: PointerEvent) => {
      pointers.delete(event.pointerId);
      if (start === undefined || pointers.size >= 2) return;
      start = undefined;
      if (content.current !== null) content.current.style.transform = "";
      commit(ratio);
      ratio = 1;
    };
    element.addEventListener("pointerdown", down);
    element.addEventListener("pointermove", move);
    element.addEventListener("pointerup", end);
    element.addEventListener("pointercancel", end);
    return () => {
      element.removeEventListener("pointerdown", down);
      element.removeEventListener("pointermove", move);
      element.removeEventListener("pointerup", end);
      element.removeEventListener("pointercancel", end);
    };
  }, [scroller]);
  return content;
}

function PdfPage({
  document,
  index,
  total,
  scale,
  ratio,
  visible,
}: {
  document: PdfDocument;
  index: number;
  total: number;
  scale: number;
  ratio: number;
  visible: boolean;
}) {
  const { t } = useLingui();
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [loadedSize, setLoadedSize] = useState<PdfPageSize>();
  const known = index === 0 ? document.firstPage : loadedSize;
  const size = known ?? document.firstPage;
  const width = Math.round(size.width * scale);
  const height = Math.round(size.height * scale);
  const sized = known !== undefined;
  useEffect(() => {
    if (!visible || sized) return;
    let current = true;
    document.pageSize(index).then(
      (next) => {
        if (current) setLoadedSize(next);
      },
      () => undefined,
    );
    return () => {
      current = false;
    };
  }, [document, index, visible, sized]);
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!visible || !sized || canvas === null) return;
    const pixels = Math.min(
      ratio,
      Math.sqrt(MAX_CANVAS_PIXELS / Math.max(1, width * height)),
    );
    canvas.width = Math.floor(width * pixels);
    canvas.height = Math.floor(height * pixels);
    const render = document.render(index, canvas, scale * pixels);
    render.promise.catch(() => undefined);
    return () => {
      render.cancel();
    };
  }, [document, index, scale, ratio, visible, sized, width, height]);
  const page = index + 1;
  return (
    <div
      data-pdf-page={index}
      className="shrink-0 bg-card ring-1 ring-border"
      style={{ width, height }}
    >
      <canvas
        ref={canvasRef}
        role="img"
        aria-label={t`Page ${page} of ${total}`}
        className="block size-full"
      />
    </div>
  );
}

export function PdfSlide({
  item,
  active,
  scale,
  onScale,
  onPage,
}: { item: MediaItemDto; active: boolean } & PdfView) {
  const { t } = useLingui();
  const wide = useMediaQuery(WIDE_SCREEN_QUERY);
  const [started, setStarted] = useState(active);
  if (active && !started) setStarted(true);
  const { document, failed, retry } = usePdfDocument(item.id, started);
  const scrollerRef = useRef<HTMLDivElement>(null);
  const width = useWidth(scrollerRef);
  const ratio = useDevicePixelRatio();
  const pageCount = document?.pageCount ?? 0;
  const visible = useVisiblePages(scrollerRef, pageCount);
  const pinchContent = usePinchZoom(scrollerRef, scale, onScale);
  const { subscribeSensors } = useController();
  const fitWidth = Math.min(
    (width > 0 ? width : FIT_FALLBACK_WIDTH) - 2 * (wide ? PAGE_GUTTER_PX : 8),
    FIT_MAX_WIDTH,
  );
  const widest = Math.max(1, document?.firstPage.width ?? 1);
  const pageScale = (Math.max(fitWidth, 120) / widest) * scale;
  const reportedPage = useRef(0);
  const zoomBy = useEffectEvent((factor: number) => {
    onScale(clampPdfZoom(scale * factor));
  });

  function reportPage() {
    const scroller = scrollerRef.current;
    if (scroller === null || pageCount === 0) return;
    const line = scroller.scrollTop + scroller.clientHeight / 3;
    let current = 1;
    let top = Number.NEGATIVE_INFINITY;
    for (const element of scroller.querySelectorAll<HTMLElement>(
      "[data-pdf-page]",
    )) {
      if (element.offsetTop <= line && element.offsetTop > top) {
        top = element.offsetTop;
        current = Number(element.dataset["pdfPage"]) + 1;
      }
    }
    if (current !== reportedPage.current) {
      reportedPage.current = current;
      onPage(current, pageCount);
    }
  }

  const announcePage = useEffectEvent(() => {
    reportedPage.current = 0;
    reportPage();
  });
  useEffect(() => {
    if (active && document !== undefined) announcePage();
  }, [active, document]);

  const previousScale = useRef(scale);
  useLayoutEffect(() => {
    const scroller = scrollerRef.current;
    const before = previousScale.current;
    previousScale.current = scale;
    if (scroller === null || before === scale) return;
    const factor = scale / before;
    scroller.scrollTop *= factor;
    scroller.scrollLeft =
      (scroller.scrollLeft + scroller.clientWidth / 2) * factor -
      scroller.clientWidth / 2;
  }, [scale]);

  useEffect(() => {
    if (!active) return;
    const keys = subscribeSensors(
      EVENT_ON_KEY_DOWN,
      (event: React.KeyboardEvent) => {
        if (event.key === "+" || event.key === "=") zoomBy(PDF_ZOOM_STEP);
        else if (event.key === "-") zoomBy(1 / PDF_ZOOM_STEP);
      },
    );
    const wheel = subscribeSensors(
      EVENT_ON_WHEEL,
      (event: React.WheelEvent) => {
        if (event.ctrlKey) zoomBy(Math.exp(-event.deltaY / 200));
      },
    );
    return () => {
      keys();
      wheel();
    };
  }, [active, subscribeSensors]);

  return (
    <div
      ref={scrollerRef}
      role="region"
      aria-label={item.name}
      // eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex
      tabIndex={0}
      onScroll={reportPage}
      className={cn(
        "absolute inset-0 overflow-auto overscroll-contain outline-none focus-ring focus-visible:ring-inset",
        scale > 1 ? "touch-pan-x touch-pan-y" : "touch-pan-y",
        SLIDE_INSET_CLASS,
      )}
    >
      {failed ? (
        <SlideState
          item={item}
          text={t`Could not open the PDF.`}
          retry={retry}
        />
      ) : document === undefined ? (
        <p className="text-center text-sm text-muted-foreground">
          <Trans>Loading the PDF…</Trans>
        </p>
      ) : (
        <div
          ref={pinchContent}
          className="mx-auto flex w-max origin-top flex-col items-center gap-2 px-2 md:gap-4 md:px-6"
        >
          {Array.from({ length: document.pageCount }, (_, index) => (
            <PdfPage
              key={index}
              document={document}
              index={index}
              total={document.pageCount}
              scale={pageScale}
              ratio={ratio}
              visible={visible.has(index)}
            />
          ))}
        </div>
      )}
    </div>
  );
}
