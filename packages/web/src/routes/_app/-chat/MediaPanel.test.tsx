import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  RouterProvider,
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

import { chooseOption, ComponentTestingProvider } from "@/components/testUtils";
import type { LinkDto, LinkQuery } from "@/definitions/link.defn";
import type { MediaItemDto, MediaQuery } from "@/definitions/media.defn";

import { MediaBrowserSearch } from "./mediaBrowser";
import { MediaPanel } from "./MediaPanel";
import { MediaViewerContext } from "./mediaViewerControls";

type InfiniteOptions = {
  input: (page: unknown) => unknown;
  initialPageParam: unknown;
  getNextPageParam: (page: never) => unknown;
};

const mocks = vi.hoisted(() => ({
  media: vi.fn<(input: MediaQuery) => Promise<unknown>>(),
  links: vi.fn<(input: LinkQuery) => Promise<unknown>>(),
  open: vi.fn(),
}));

function infiniteOptions(
  name: string,
  call: (input: never) => Promise<unknown>,
) {
  return (options: InfiniteOptions) => ({
    queryKey: [name, options.input(undefined)],
    queryFn: ({ pageParam }: { pageParam: unknown }) =>
      call(options.input(pageParam) as never),
    initialPageParam: options.initialPageParam,
    getNextPageParam: options.getNextPageParam,
  });
}

vi.mock("@/lib/orpc", () => ({
  orpc: {
    chat: {
      media: { infiniteOptions: infiniteOptions("media", mocks.media) },
      links: { infiniteOptions: infiniteOptions("links", mocks.links) },
      threads: {
        queryOptions: () => ({
          queryKey: ["threads"],
          queryFn: () => Promise.resolve([{ id: THREAD, title: "Plans" }]),
        }),
      },
      list: { infiniteOptions: () => ({}) },
    },
  },
}));

const THREAD = "0198f2a0-0000-7000-8000-0000000000aa";

function file(
  index: number,
  overrides: Partial<MediaItemDto> = {},
): MediaItemDto {
  const id = `0198f2a0-0000-7000-8000-00000000000${String(index)}`;
  return {
    id,
    name: `photo-${String(index)}.png`,
    size: 2048,
    mediaType: "image/png",
    width: 10,
    height: 10,
    messageId: id,
    threadId: null,
    author: "user",
    createdAt: new Date(2025, 2, 10 + index),
    excerpt: "",
    ...overrides,
  };
}

const LINK: LinkDto = {
  id: "0198f2a0-0000-7000-8000-000000000101",
  url: "https://example.com/recipes",
  title: "Recipes",
  domain: "example.com",
  previewId: null,
  preview: null,
  messageId: "0198f2a0-0000-7000-8000-000000000102",
  threadId: THREAD,
  author: "assistant",
  createdAt: new Date(2025, 0, 5),
};

class FakeIntersectionObserver {
  observe() {
    return undefined;
  }
  disconnect() {
    return undefined;
  }
}

function renderPanel(path: string) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  const root = createRootRoute({ component: Outlet });
  const app = createRoute({ getParentRoute: () => root, id: "_app" });
  const chat = createRoute({
    getParentRoute: () => app,
    id: "_chat",
    validateSearch: z.object({
      media: z.string().optional(),
      mediaFrom: z.literal("list").optional(),
    }),
    component: Outlet,
  });
  const media = createRoute({
    getParentRoute: () => chat,
    path: "media",
    validateSearch: MediaBrowserSearch,
    component: MediaPanel,
  });
  const home = createRoute({
    getParentRoute: () => chat,
    path: "/",
    component: () => null,
  });
  const thread = createRoute({
    getParentRoute: () => chat,
    path: "threads/$threadId",
    component: () => null,
  });
  const router = createRouter({
    routeTree: root.addChildren([
      app.addChildren([chat.addChildren([media, home, thread])]),
    ]),
    history: createMemoryHistory({ initialEntries: [path] }),
  });
  render(
    <ComponentTestingProvider>
      <QueryClientProvider client={queryClient}>
        <MediaViewerContext value={mocks.open}>
          <RouterProvider router={router} />
        </MediaViewerContext>
      </QueryClientProvider>
    </ComponentTestingProvider>,
  );
  return router;
}

function search(router: ReturnType<typeof renderPanel>) {
  return router.state.location.search as Record<string, unknown>;
}

describe("MediaPanel", () => {
  beforeEach(() => {
    vi.stubGlobal("IntersectionObserver", FakeIntersectionObserver);
    vi.stubGlobal(
      "matchMedia",
      vi.fn(() => ({
        matches: false,
        addEventListener: () => undefined,
        removeEventListener: () => undefined,
      })),
    );
    mocks.media.mockImplementation((input) =>
      Promise.resolve({
        scope: input.scope ?? "main",
        items:
          input.kinds?.includes("image") === true ? [file(1), file(2)] : [],
        offset: 0,
        total: input.kinds?.includes("image") === true ? 2 : 0,
      }),
    );
    mocks.links.mockResolvedValue({ items: [LINK], hasMore: false, total: 1 });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
    mocks.media.mockReset();
    mocks.links.mockReset();
    mocks.open.mockReset();
  });

  it("shows images newest first by month and opens them in the viewer with this list", async () => {
    renderPanel("/media?scope=main");

    const panel = await screen.findByRole("tabpanel");
    const newest = await within(panel).findByRole("button", {
      name: /^Image: photo-2\.png, /u,
    });
    expect(mocks.media).toHaveBeenCalledWith(
      expect.objectContaining({ scope: "main", kinds: ["image", "video"] }),
    );
    expect(
      within(panel).getByRole("heading", { name: "March 2025" }),
    ).toBeVisible();
    const tiles = within(panel).getAllByRole("listitem");
    expect(within(tiles[0] as HTMLElement).getByRole("button")).toBe(newest);

    fireEvent.click(newest);
    expect(mocks.open).toHaveBeenCalledWith(file(2).id, { fromList: true });
    expect(
      within(tiles[0] as HTMLElement).getByRole("link", {
        name: "Show in chat",
      }),
    ).toHaveAttribute("href", `/?message=${file(2).messageId}`);
  });

  it("switches tabs and applies the type and sender filters", async () => {
    const router = renderPanel(`/media?scope=${THREAD}`);
    await screen.findByRole("button", { name: /photo-2\.png/u });

    fireEvent.click(screen.getByRole("tab", { name: "Docs" }));
    expect(
      await screen.findByText(/No documents in this thread yet/u),
    ).toBeInTheDocument();
    expect(search(router)).toMatchObject({ tab: "docs" });
    expect(mocks.media).toHaveBeenLastCalledWith(
      expect.objectContaining({
        scope: THREAD,
        kinds: ["pdf", "text", "audio", "other"],
      }),
    );

    fireEvent.click(screen.getByRole("button", { name: "Filters" }));
    await chooseOption("Type", "PDF");
    await chooseOption("Sender", "Sent by assistant");
    await screen.findByText(/No documents match/u);
    expect(mocks.media).toHaveBeenLastCalledWith(
      expect.objectContaining({ kinds: ["pdf"], author: "assistant" }),
    );
    expect(search(router)).toMatchObject({ type: "pdf", sender: "assistant" });

    fireEvent.click(
      screen.getByRole("button", { name: "Clear search and filters" }),
    );
    await screen.findByText(/No documents in this thread yet/u);
    expect(search(router)).toEqual({ tab: "docs", scope: THREAD });
  });

  it("lists links and filters by scope and date", async () => {
    const router = renderPanel("/media?scope=main&tab=links");

    const link = await screen.findByRole("link", {
      name: /Recipes.*opens in a new tab/u,
    });
    expect(link).toHaveAttribute("href", LINK.url);
    expect(link).toHaveAttribute("target", "_blank");
    expect(screen.getByText(/example\.com/u)).toBeVisible();
    expect(screen.getByRole("link", { name: "Show in chat" })).toHaveAttribute(
      "href",
      `/threads/${THREAD}?message=${LINK.messageId}`,
    );

    fireEvent.click(screen.getByRole("button", { name: "Filters" }));
    await chooseOption("Show from", "All threads");
    fireEvent.click(screen.getByRole("button", { name: "Any date" }));
    fireEvent.change(await screen.findByLabelText("From"), {
      target: { value: "2025-01-01" },
    });
    fireEvent.change(screen.getByLabelText("To"), {
      target: { value: "2025-01-31" },
    });

    await vi.waitFor(() => {
      expect(mocks.links).toHaveBeenLastCalledWith(
        expect.objectContaining({
          scope: "all",
          from: new Date(2025, 0, 1),
          to: new Date(2025, 1, 1),
        }),
      );
    });
    expect(search(router)).toMatchObject({
      scope: "all",
      from: "2025-01-01",
      to: "2025-01-31",
    });
    fireEvent.keyDown(screen.getByLabelText("From"), { key: "Escape" });
    expect(await screen.findByText("Plans")).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Filters" }));
    fireEvent.click(
      screen.getByRole("button", { name: "Remove filter: All threads" }),
    );
    await vi.waitFor(() => {
      expect(search(router)).toMatchObject({ scope: "main" });
    });
    fireEvent.click(
      screen.getByRole("button", { name: /Remove filter: Jan/u }),
    );
    await vi.waitFor(() => {
      expect(search(router)).not.toHaveProperty("from");
    });
    expect(search(router)).toMatchObject({ scope: "main" });
  });

  it("shows the thumbnail, title and description of a link preview", async () => {
    const previewId = "0198f2a0-0000-7000-8000-000000000103";
    mocks.links.mockResolvedValue({
      items: [
        {
          ...LINK,
          previewId,
          preview: {
            id: previewId,
            title: "Weeknight recipes",
            description: "Quick dinners for every day",
            siteName: "Example",
            image: { width: 1200, height: 630 },
          },
        },
      ],
      hasMore: false,
      total: 1,
    });
    renderPanel("/media?scope=main&tab=links");

    const link = await screen.findByRole("link", {
      name: /Weeknight recipes.*opens in a new tab.*Quick dinners/u,
    });
    expect(link.querySelector("img")).toHaveAttribute(
      "src",
      `/api/link-previews/${previewId}/image`,
    );
  });

  it("searches after typing stops", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const router = renderPanel("/media?scope=main&tab=links");
    await screen.findByRole("link", { name: /Recipes/u });

    fireEvent.change(
      screen.getByRole("searchbox", { name: "Search files and links" }),
      { target: { value: "recipe" } },
    );
    expect(search(router)).not.toHaveProperty("q");
    await act(() => vi.advanceTimersByTimeAsync(400));

    expect(search(router)).toMatchObject({ q: "recipe" });
    await vi.waitFor(() => {
      expect(mocks.links).toHaveBeenLastCalledWith(
        expect.objectContaining({ query: "recipe" }),
      );
    });
  });
});
