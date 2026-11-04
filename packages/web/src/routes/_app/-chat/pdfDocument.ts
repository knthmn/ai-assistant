import {
  getDocument,
  GlobalWorkerOptions,
  type PDFPageProxy,
} from "pdfjs-dist";

export interface PdfPageSize {
  width: number;
  height: number;
}

export interface PdfRender {
  promise: Promise<void>;
  cancel: () => void;
}

export interface PdfDocument {
  pageCount: number;
  firstPage: PdfPageSize;
  pageSize: (index: number) => Promise<PdfPageSize>;
  render: (
    index: number,
    canvas: HTMLCanvasElement,
    scale: number,
  ) => PdfRender;
  destroy: () => void;
}

function sizeOf(page: PDFPageProxy): PdfPageSize {
  const { width, height } = page.getViewport({ scale: 1 });
  return { width, height };
}

export async function openPdf(data: ArrayBuffer): Promise<PdfDocument> {
  GlobalWorkerOptions.workerSrc ||= (
    await import("pdfjs-dist/build/pdf.worker.min.mjs?url")
  ).default;
  const task = getDocument({ data });
  try {
    const document = await task.promise;
    const first = await document.getPage(1);
    const pages = new Map<number, Promise<PDFPageProxy>>([
      [0, Promise.resolve(first)],
    ]);
    const page = (index: number) => {
      let found = pages.get(index);
      if (found === undefined) {
        found = document.getPage(index + 1);
        pages.set(index, found);
      }
      return found;
    };
    return {
      pageCount: document.numPages,
      firstPage: sizeOf(first),
      pageSize: async (index) => sizeOf(await page(index)),
      render: (index, canvas, scale) => {
        let cancelled = false;
        let cancel = () => {
          cancelled = true;
        };
        const promise = page(index).then(async (loaded) => {
          if (cancelled) return;
          const render = loaded.render({
            canvas,
            viewport: loaded.getViewport({ scale }),
          });
          cancel = () => {
            render.cancel();
          };
          await render.promise;
        });
        return {
          promise,
          cancel: () => {
            cancel();
          },
        };
      },
      destroy: () => {
        void task.destroy();
      },
    };
  } catch (error) {
    void task.destroy();
    throw error;
  }
}
