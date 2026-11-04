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
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vite-plus/test";
import * as z from "zod";

import { ComponentTestingProvider } from "@/components/testUtils";
import type { MediaItemDto, MediaQuery } from "@/definitions/media.defn";

import { MediaViewer } from "./MediaViewer";
import { useMediaViewerControls } from "./mediaViewerControls";

const mocks = vi.hoisted(() => ({ media: vi.fn() }));

vi.mock("@/lib/orpc", () => ({
  client: { chat: { media: mocks.media } },
  orpc: { chat: { threads: { queryOptions: () => ({}) } } },
}));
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

function Harness() {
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
      <MediaViewer mediaId={media} controls={controls} threads={[]} />
    </>
  );
}

function renderViewer(path = "/") {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  const router = createRouter({
    routeTree: createRootRoute({
      validateSearch: z.object({ media: z.string().optional() }),
      component: Harness,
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
  beforeEach(() => {
    vi.stubGlobal("ResizeObserver", FakeResizeObserver);
    vi.stubGlobal("scrollTo", vi.fn());
    vi.stubGlobal(
      "matchMedia",
      vi.fn(() => ({
        matches: false,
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
  });

  it("opens the file from the URL with its neighbors", async () => {
    renderViewer(`/?media=${ids[1]}`);

    expect(
      await screen.findByRole("dialog", { name: "Media viewer" }),
    ).toBeInTheDocument();
    expect(await screen.findByRole("status")).toHaveTextContent("2 of 3");
    expect(screen.getByText("Caption 2")).toBeInTheDocument();
    expect(mocks.media).toHaveBeenCalledWith(
      expect.objectContaining({ around: ids[1], kinds: ["image"] }),
    );
    expect(
      screen.getByRole("link", { name: "Download" }).getAttribute("href"),
    ).toBe(`/api/files/${ids[1]}?download=1`);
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
});
