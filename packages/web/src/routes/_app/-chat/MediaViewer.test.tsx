import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  createMemoryHistory,
  createRootRoute,
  createRouter,
  RouterProvider,
  useSearch,
} from "@tanstack/react-router";
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vite-plus/test";
import * as z from "zod";

import { ComponentTestingProvider } from "@/components/testUtils";
import type { MediaItemDto, MediaQuery } from "@/definitions/media.defn";

import type { MediaViewerList } from "./mediaBrowser";
import { MediaViewer } from "./MediaViewer";
import { useMediaViewerControls } from "./mediaViewerControls";

const mocks = vi.hoisted(() => ({ media: vi.fn(), openPdf: vi.fn() }));

vi.mock("@/lib/orpc", () => ({
  client: { chat: { media: mocks.media } },
  orpc: { chat: { threads: { queryOptions: () => ({}) } } },
}));
vi.mock("./pdfDocument", () => ({ openPdf: mocks.openPdf }));
vi.mock("@/lib/nativeApp", () => ({
  isNativeApp: () => false,
  useIsNativeApp: () => false,
}));

const ids = [
  "0198f2a0-0000-7000-8000-000000000001",
  "0198f2a0-0000-7000-8000-000000000002",
  "0198f2a0-0000-7000-8000-000000000003",
] as const;

function item(id: string, index: number): MediaItemDto {
  return {
    id,
    name: `photo-${String(index + 1)}.png`,
    size: 100,
    mediaType: "image/png",
    width: null,
    height: null,
    messageId: id,
    threadId: null,
    author: "user",
    createdAt: new Date("2025-01-01T10:00:00Z"),
    excerpt: `Caption ${String(index + 1)}`,
  };
}

const items = ids.map(item);

class FakeResizeObserver {
  observe() {
    return undefined;
  }
  unobserve() {
    return undefined;
  }
  disconnect() {
    return undefined;
  }
}

function Harness({ list }: { list?: MediaViewerList | undefined }) {
  const media = useSearch({
    strict: false,
    select: (search) => search.media,
  });
  const controls = useMediaViewerControls();
  return (
    <>
      <button
        type="button"
        onClick={() => {
          controls.open(ids[1]);
        }}
      >
        Open photo
      </button>
      <button
        type="button"
        onClick={() => {
          controls.open(ids[1], { fromList: true });
        }}
      >
        Open from list
      </button>
      <MediaViewer
        mediaId={media}
        list={list}
        controls={controls}
        threads={[]}
      />
    </>
  );
}

function renderViewer(path = "/", list?: MediaViewerList) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  const router = createRouter({
    routeTree: createRootRoute({
      validateSearch: z.object({
        media: z.string().optional(),
        mediaFrom: z.literal("list").optional(),
      }),
      component: () => <Harness list={list} />,
    }),
    history: createMemoryHistory({ initialEntries: [path] }),
  });
  render(
    <ComponentTestingProvider>
      <QueryClientProvider client={queryClient}>
        <RouterProvider router={router} />
      </QueryClientProvider>
    </ComponentTestingProvider>,
  );
  return router;
}

function media(router: ReturnType<typeof renderViewer>) {
  return (router.state.location.search as { media?: string }).media;
}

describe("MediaViewer", () => {
  beforeAll(async () => {
    await import("./MediaLightbox");
  });

  beforeEach(() => {
    vi.stubGlobal("ResizeObserver", FakeResizeObserver);
    vi.stubGlobal("scrollTo", vi.fn());
    vi.stubGlobal(
      "matchMedia",
      vi.fn(() => ({
        matches: true,
        addEventListener: () => undefined,
        removeEventListener: () => undefined,
      })),
    );
    mocks.media.mockImplementation((input: MediaQuery) =>
      Promise.resolve({
        scope: "main",
        items: input.around === undefined ? [] : items,
        offset: 0,
        total: items.length,
      }),
    );
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    mocks.media.mockReset();
    mocks.openPdf.mockReset();
  });

  it("opens the file from the URL with its neighbors", async () => {
    renderViewer(`/?media=${ids[1]}`);

    expect(
      await screen.findByRole("dialog", { name: "Media viewer" }),
    ).toBeInTheDocument();
    expect(await screen.findByRole("status")).toHaveTextContent("2 of 3");
    expect(screen.getByText("Caption 2")).toBeInTheDocument();
    expect(mocks.media).toHaveBeenCalledWith(
      expect.objectContaining({ around: ids[1] }),
    );
    expect(mocks.media.mock.calls[0]?.[0]).not.toHaveProperty("kinds");
    expect(
      screen.getByRole("link", { name: "Download" }).getAttribute("href"),
    ).toBe(`/api/files/${ids[1]}?download=1`);
  });

  it("steps through the list of the media view with its filters", async () => {
    const list: MediaViewerList = {
      scope: "all",
      kinds: ["image", "video"],
      query: "photo",
      author: "user",
      from: new Date(2025, 0, 1),
    };
    const router = renderViewer("/", list);

    fireEvent.click(
      await screen.findByRole("button", { name: "Open from list" }),
    );
    expect(await screen.findByRole("status")).toHaveTextContent("2 of 3");
    expect(router.state.location.search).toEqual({
      media: ids[1],
      mediaFrom: "list",
    });
    expect(mocks.media).toHaveBeenCalledWith({
      ...list,
      around: ids[1],
      limit: expect.any(Number) as number,
    });

    const arrow = screen.getByRole("button", { name: "Next file" });
    arrow.focus();
    fireEvent.click(arrow);
    await vi.waitFor(() => {
      expect(router.state.location.search).toEqual({
        media: ids[2],
        mediaFrom: "list",
      });
    });

    expect(arrow).toHaveFocus();
    expect(arrow).toHaveAttribute("aria-disabled", "true");
    fireEvent.click(screen.getByRole("button", { name: "Close viewer" }));
    await vi.waitFor(() => {
      expect(router.state.location.search).toEqual({});
    });
  });

  it("shows the thumbnail until the original loads", async () => {
    mocks.media.mockImplementation(() =>
      Promise.resolve({
        scope: "main",
        items: items.map((entry) => ({ ...entry, width: 1200, height: 800 })),
        offset: 0,
        total: items.length,
      }),
    );
    renderViewer(`/?media=${ids[1]}`);

    const dialog = await screen.findByRole("dialog", { name: "Media viewer" });
    const thumbnail = await vi.waitFor(() => {
      const found = dialog.querySelector(
        `img[src="/api/files/${ids[1]}/thumbnail"]`,
      );
      if (found === null) throw new Error("no thumbnail");
      return found;
    });
    const original = dialog.querySelector<HTMLImageElement>(
      `img[src="/api/files/${ids[1]}"]`,
    );
    if (original === null) throw new Error("no original");

    fireEvent.load(original);

    await vi.waitFor(() => {
      expect(thumbnail).not.toBeInTheDocument();
    });
  });

  it("removes the thumbnail when the original fails", async () => {
    mocks.media.mockImplementation(() =>
      Promise.resolve({
        scope: "main",
        items: items.map((entry) => ({ ...entry, width: 1200, height: 800 })),
        offset: 0,
        total: items.length,
      }),
    );
    renderViewer(`/?media=${ids[1]}`);

    const dialog = await screen.findByRole("dialog", { name: "Media viewer" });
    const original = await vi.waitFor(() => {
      const found = dialog.querySelector<HTMLImageElement>(
        `img[src="/api/files/${ids[1]}"]`,
      );
      if (found === null) throw new Error("no original");
      return found;
    });
    expect(
      dialog.querySelector(`img[src="/api/files/${ids[1]}/thumbnail"]`),
    ).not.toBeNull();

    fireEvent.error(original);

    await vi.waitFor(() => {
      expect(
        dialog.querySelector(`img[src="/api/files/${ids[1]}/thumbnail"]`),
      ).toBeNull();
    });
  });

  it("offers Retry and Download even for an image with no dimensions", async () => {
    renderViewer(`/?media=${ids[1]}`);
    const image = await screen.findByRole("img", { name: "photo-2.png" });
    fireEvent.error(image);
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Could not load the image.",
    );
    expect(screen.getByRole("link", { name: "Download file" })).toHaveAttribute(
      "href",
      `/api/files/${ids[1]}?download=1`,
    );
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(await screen.findByRole("img", { name: "photo-2.png" })).not.toBe(
      image,
    );
  });
  it("loads the original directly when the size is unknown", async () => {
    renderViewer(`/?media=${ids[1]}`);

    const dialog = await screen.findByRole("dialog", { name: "Media viewer" });
    await vi.waitFor(() => {
      expect(
        dialog.querySelector(`img[src="/api/files/${ids[1]}"]`),
      ).not.toBeNull();
    });
    expect(dialog.querySelector('img[src$="/thumbnail"]')).toBeNull();
  });

  it("announces the position only once", async () => {
    renderViewer(`/?media=${ids[1]}`);

    await vi.waitFor(() => {
      expect(screen.getByRole("status")).toHaveTextContent("2 of 3");
    });
    const carousel = screen.getByRole("region", { name: "Files" });
    expect(carousel).toHaveAttribute("aria-live", "off");
  });

  it("shows a load error with a retry", async () => {
    mocks.media.mockRejectedValueOnce(new Error("offline"));
    renderViewer(`/?media=${ids[1]}`);

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("Could not load the files.");
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));

    await vi.waitFor(() => {
      expect(screen.getByRole("status")).toHaveTextContent("2 of 3");
    });
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("shows feedback inside the viewer", async () => {
    const write = vi.fn(() => Promise.reject(new Error("denied")));
    Object.assign(navigator, { clipboard: { write } });
    vi.stubGlobal("ClipboardItem", vi.fn());
    vi.stubGlobal(
      "fetch",
      vi.fn(() =>
        Promise.resolve(new Response(new Blob(["x"], { type: "image/png" }))),
      ),
    );
    try {
      renderViewer(`/?media=${ids[0]}`);

      fireEvent.click(
        await screen.findByRole("button", { name: "Copy image" }),
      );

      const viewer = screen.getByRole("dialog", { name: "Media viewer" });
      expect(
        await within(viewer).findByText("Could not copy the image."),
      ).toBeInTheDocument();
    } finally {
      act(() => {
        Reflect.deleteProperty(navigator, "clipboard");
      });
    }
  });

  it("disables file actions while sharing", async () => {
    const pending = Promise.withResolvers<undefined>();
    vi.stubGlobal(
      "fetch",
      vi.fn(() => Promise.resolve(new Response("photo"))),
    );
    Object.assign(navigator, {
      share: () => pending.promise,
      canShare: () => true,
      clipboard: { write: vi.fn() },
    });
    vi.stubGlobal("ClipboardItem", vi.fn());
    try {
      renderViewer(`/?media=${ids[0]}`);
      const share = await screen.findByRole("button", { name: "Share" });
      fireEvent.click(share);
      expect(share).toHaveAttribute("aria-disabled", "true");
      expect(
        screen.getByRole("button", { name: "Copy image" }),
      ).toHaveAttribute("aria-disabled", "true");
      expect(screen.getByLabelText("Download")).not.toHaveAttribute("href");
      pending.resolve(undefined);
      await vi.waitFor(() => {
        expect(screen.getByRole("link", { name: "Download" })).toBeVisible();
      });
    } finally {
      for (const key of ["share", "canShare", "clipboard"])
        Reflect.deleteProperty(navigator, key);
    }
  });
  it("steps to the next file with the arrow key", async () => {
    const router = renderViewer(`/?media=${ids[1]}`);
    const status = await screen.findByRole("status");
    await vi.waitFor(() => {
      expect(status).toHaveTextContent("2 of 3");
    });

    fireEvent.keyDown(document.activeElement ?? document.body, {
      key: "ArrowRight",
    });

    await vi.waitFor(() => {
      expect(media(router)).toBe(ids[2]);
    });
    expect(await screen.findByText("Caption 3")).toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent("3 of 3");
  });

  it("closes with Escape and gives the focus back", async () => {
    const router = renderViewer();
    const opener = await screen.findByRole("button", { name: "Open photo" });
    opener.focus();
    fireEvent.click(opener);
    await screen.findByRole("dialog", { name: "Media viewer" });
    await vi.waitFor(() => {
      expect(screen.getByRole("status")).toHaveTextContent("2 of 3");
    });

    fireEvent.keyDown(document.activeElement ?? document.body, {
      key: "Escape",
    });

    await vi.waitFor(() => {
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    });
    expect(media(router)).toBeUndefined();
    expect(opener).toHaveFocus();
  });

  it("hides share and copy when the browser lacks the APIs", async () => {
    vi.stubGlobal("ClipboardItem", undefined);
    renderViewer(`/?media=${ids[0]}`);

    await screen.findByRole("link", { name: "Download" });
    expect(
      screen.queryByRole("button", { name: "Share" }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Copy image" }),
    ).not.toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Show in chat" }),
    ).toBeInTheDocument();
  });

  it("shows share and copy when the browser has the APIs", async () => {
    Object.assign(navigator, {
      share: vi.fn(),
      canShare: vi.fn(() => true),
      clipboard: { write: vi.fn() },
    });
    vi.stubGlobal("ClipboardItem", vi.fn());
    try {
      renderViewer(`/?media=${ids[0]}`);

      expect(
        await screen.findByRole("button", { name: "Share" }),
      ).toBeInTheDocument();
      expect(
        screen.getByRole("button", { name: "Copy image" }),
      ).toBeInTheDocument();
    } finally {
      act(() => {
        Reflect.deleteProperty(navigator, "share");
        Reflect.deleteProperty(navigator, "canShare");
        Reflect.deleteProperty(navigator, "clipboard");
      });
    }
  });

  describe("file slides", () => {
    const fileId = "0198f2a0-0000-7000-8000-000000000010";

    function showFile(name: string, mediaType: string, size = 100) {
      const file = { ...item(fileId, 0), name, mediaType, size };
      mocks.media.mockImplementation(() =>
        Promise.resolve({
          scope: "main",
          items: [file],
          offset: 0,
          total: 1,
        }),
      );
      renderViewer(`/?media=${fileId}`);
      return screen.findByRole("dialog", { name: "Media viewer" });
    }

    function findPre(dialog: HTMLElement) {
      return vi.waitFor(() => {
        const found = dialog.querySelector("pre");
        if (found === null) throw new Error("no text");
        return found;
      });
    }

    function stubFetch(body: BodyInit) {
      const fetch = vi.fn(() => Promise.resolve(new Response(body)));
      vi.stubGlobal("fetch", fetch);
      return fetch;
    }

    it.each([
      ["video/webm", "video", "clip.webm"],
      ["audio/mpeg", "audio", "song.mp3"],
    ])("retries failed %s playback", async (type, tag, name) => {
      const dialog = await showFile(name, type);
      const player = await within(dialog).findByLabelText(name, {
        selector: tag,
      });
      fireEvent.error(player);
      expect(await screen.findByRole("alert")).toHaveTextContent(
        "Could not play",
      );
      expect(
        screen.getByRole("link", { name: "Download file" }),
      ).toHaveAttribute("href", `/api/files/${fileId}?download=1`);
      fireEvent.click(screen.getByRole("button", { name: "Retry" }));
      expect(dialog.querySelector(tag)).toBeInTheDocument();
    });
    it("retries a failed text request", async () => {
      const fetch = stubFetch("hello");
      fetch.mockRejectedValueOnce(new Error("Offline"));
      const dialog = await showFile("notes.txt", "text/plain");
      expect(await screen.findByRole("alert")).toHaveTextContent(
        "Could not load the file.",
      );
      fireEvent.click(screen.getByRole("button", { name: "Retry" }));
      expect(await findPre(dialog)).toHaveTextContent("hello");
    });
    it("plays a video with the native player", async () => {
      const dialog = await showFile("clip.mp4", "video/mp4");

      const video = await vi.waitFor(() => {
        const found = dialog.querySelector("video");
        if (found === null) throw new Error("no video");
        return found;
      });
      expect(video).toHaveAttribute("src", `/api/files/${fileId}`);
      expect(video).toHaveAttribute("controls");
      expect(video).toHaveAccessibleName("clip.mp4");
    });

    it("plays audio with the native player", async () => {
      const dialog = await showFile("song.mp3", "audio/mpeg");

      const audio = await vi.waitFor(() => {
        const found = dialog.querySelector("audio");
        if (found === null) throw new Error("no audio");
        return found;
      });
      expect(audio).toHaveAttribute("src", `/api/files/${fileId}`);
      expect(
        within(dialog).getByText("song.mp3", { selector: "p.font-medium" }),
      ).toBeInTheDocument();
    });

    it("shows a card with download for other files", async () => {
      const dialog = await showFile("archive.zip", "application/zip");

      expect(
        await within(dialog).findByText("No preview for this type of file."),
      ).toBeInTheDocument();
      expect(
        within(dialog).getByRole("link", { name: "Download file" }),
      ).toHaveAttribute("href", `/api/files/${fileId}?download=1`);
      expect(
        screen.queryByRole("link", { name: "Open in new tab" }),
      ).not.toBeInTheDocument();
      expect(
        screen.queryByRole("button", { name: "Copy image" }),
      ).not.toBeInTheDocument();
    });

    it("shows a video type outside the allow-list as a card", async () => {
      const dialog = await showFile("clip.mov", "video/quicktime");

      expect(
        await within(dialog).findByText("No preview for this type of file."),
      ).toBeInTheDocument();
      expect(dialog.querySelector("video")).toBeNull();
    });

    it("shows text as text with a range request", async () => {
      const fetch = stubFetch("<b>hello</b>\nworld");
      const dialog = await showFile("notes.txt", "text/plain");

      const pre = await findPre(dialog);
      expect(
        within(dialog).getByRole("region", { name: "notes.txt" }),
      ).toHaveAttribute("tabindex", "0");
      expect(pre.textContent).toBe("<b>hello</b>\nworld");
      expect(pre.querySelector("b")).toBeNull();
      expect(fetch).toHaveBeenCalledWith(
        `/api/files/${fileId}`,
        expect.objectContaining({
          headers: { Range: "bytes=0-1048575" },
        }),
      );
      expect(
        within(dialog).queryByText(/Only the first/),
      ).not.toBeInTheDocument();
    });

    it("shows an empty text file without a request", async () => {
      const fetch = stubFetch("");
      const dialog = await showFile("empty.txt", "text/plain", 0);

      const pre = await findPre(dialog);
      expect(pre.textContent).toBe("");
      expect(fetch).not.toHaveBeenCalled();
      expect(
        within(dialog).queryByText("Could not load the file."),
      ).not.toBeInTheDocument();
    });

    it("shows a 416 answer as an empty text", async () => {
      vi.stubGlobal(
        "fetch",
        vi.fn(() => Promise.resolve(new Response(null, { status: 416 }))),
      );
      const dialog = await showFile("gone.txt", "text/plain", 10);

      const pre = await findPre(dialog);
      expect(pre.textContent).toBe("");
    });

    it("notes when the text is truncated", async () => {
      stubFetch("a".repeat(10));
      const dialog = await showFile("big.log", "text/plain", 5 * 1024 * 1024);

      expect(
        await within(dialog).findByText(
          /Only the first 1 MB of this file is shown/,
        ),
      ).toBeInTheDocument();
    });

    it("highlights code by its extension", async () => {
      stubFetch('{ "key": 1 }');
      const dialog = await showFile("data.json", "application/json");

      const pre = await findPre(dialog);
      await vi.waitFor(
        () => {
          expect(
            pre.querySelector("span[style*='--code-light']"),
          ).not.toBeNull();
        },
        { timeout: 10000 },
      );
      expect(pre.textContent).toBe('{ "key": 1 }');
    });

    it("shows a binary file as not text", async () => {
      stubFetch(new Uint8Array([0x41, 0, 0x42]));
      const dialog = await showFile("data.txt", "text/plain");

      expect(
        await within(dialog).findByText("No preview. This file is not text."),
      ).toBeInTheDocument();
    });

    it("renders PDF pages and zooms", async () => {
      const bytes = new Uint8Array([1, 2, 3]);
      stubFetch(bytes);
      const render = vi.fn(() => ({
        promise: Promise.resolve(),
        cancel: vi.fn(),
      }));
      const destroy = vi.fn();
      const pageSize = vi.fn(() =>
        Promise.resolve({ width: 600, height: 800 }),
      );
      mocks.openPdf.mockResolvedValue({
        pageCount: 2,
        firstPage: { width: 600, height: 800 },
        pageSize,
        render,
        destroy,
      });
      const dialog = await showFile("report.pdf", "application/pdf");

      expect(
        await within(dialog).findByRole("img", { name: "Page 1 of 2" }),
      ).toBeInTheDocument();
      expect(
        within(dialog).getByRole("img", { name: "Page 2 of 2" }),
      ).toBeInTheDocument();
      expect(
        await within(dialog).findByText("Page 1 of 2", { selector: "p" }),
      ).toBeInTheDocument();
      const [data] = mocks.openPdf.mock.calls[0] as [ArrayBuffer];
      expect(new Uint8Array(data)).toEqual(bytes);
      await vi.waitFor(() => {
        expect(render).toHaveBeenCalledTimes(2);
      });
      expect(pageSize.mock.calls).toEqual([[1]]);

      const zoomIn = screen.getByRole("button", { name: "Zoom in" });
      fireEvent.click(zoomIn);
      expect(await screen.findByText("125%")).toBeVisible();

      await vi.waitFor(() => {
        expect(render).toHaveBeenCalledTimes(4);
      });
      const scales = render.mock.calls.map((call) => (call as unknown[])[2]);
      expect(scales[2]).toBeCloseTo((scales[0] as number) * 1.25);
    });

    it("offers a retry when the PDF fails to open", async () => {
      stubFetch(new Uint8Array([1]));
      mocks.openPdf.mockRejectedValueOnce(new Error("broken"));
      const dialog = await showFile("report.pdf", "application/pdf");

      expect(
        await within(dialog).findByText("Could not open the PDF."),
      ).toBeInTheDocument();
      mocks.openPdf.mockResolvedValue({
        pageCount: 1,
        firstPage: { width: 600, height: 800 },
        pageSize: () => Promise.resolve({ width: 600, height: 800 }),
        render: () => ({ promise: Promise.resolve(), cancel: vi.fn() }),
        destroy: vi.fn(),
      });
      fireEvent.click(within(dialog).getByRole("button", { name: "Retry" }));

      expect(
        await within(dialog).findByRole("img", { name: "Page 1 of 1" }),
      ).toBeInTheDocument();
    });
  });
});
