import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  createMemoryHistory,
  createRootRoute,
  createRouter,
  RouterProvider,
} from "@tanstack/react-router";
import { act, fireEvent, render, screen } from "@testing-library/react";
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vite-plus/test";

import { ComponentTestingProvider } from "@/components/testUtils";
import type { MessageSearchQuery } from "@/definitions/message.defn";

import { stepMatch, useChatSearch } from "./chatSearch";
import { ChatSearchBar, ChatSearchButton } from "./ChatSearchBar";

const mocks = vi.hoisted(() => ({
  search: vi.fn<(input: MessageSearchQuery) => Promise<unknown>>(),
}));

vi.mock("@/lib/orpc", () => ({
  orpc: {
    chat: {
      search: {
        queryOptions: ({ input }: { input: MessageSearchQuery }) => ({
          queryKey: ["search", input],
          queryFn: () => mocks.search(input),
        }),
      },
    },
  },
}));

describe("stepMatch", () => {
  const ids = ["c", "b", "a"];

  it("goes to older matches and wraps to the newest", () => {
    expect(stepMatch(ids, "c", "older")).toBe("b");
    expect(stepMatch(ids, "a", "older")).toBe("c");
  });

  it("goes to newer matches and wraps to the oldest", () => {
    expect(stepMatch(ids, "b", "newer")).toBe("c");
    expect(stepMatch(ids, "c", "newer")).toBe("a");
  });

  it("starts at the newest match", () => {
    expect(stepMatch(ids, undefined, "older")).toBe("c");
    expect(stepMatch(ids, "gone", "newer")).toBe("c");
    expect(stepMatch([], undefined, "older")).toBeUndefined();
  });
});

describe("useChatSearch", () => {
  beforeEach(() => {
    mocks.search.mockResolvedValue({ ids: ["c", "b", "a"], total: 3 });
  });

  afterEach(() => {
    mocks.search.mockReset();
  });

  function renderSearch() {
    function Probe() {
      const search = useChatSearch("main");
      return (
        <>
          {search.open ? (
            <ChatSearchBar search={search} label="Search in the chat" />
          ) : (
            <ChatSearchButton search={search} label="Search in the chat" />
          )}
          <output aria-label="Jump">{search.jumpTarget ?? ""}</output>
          <output aria-label="Current">{search.currentId ?? ""}</output>
          <button
            type="button"
            onClick={() => {
              if (search.jumpTarget !== undefined) {
                search.jumped(search.jumpTarget);
              }
            }}
          >
            Jumped
          </button>
        </>
      );
    }
    const router = createRouter({
      routeTree: createRootRoute({ component: Probe }),
      history: createMemoryHistory({ initialEntries: ["/"] }),
    });
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    render(
      <ComponentTestingProvider>
        <QueryClientProvider client={queryClient}>
          <RouterProvider router={router} />
        </QueryClientProvider>
      </ComponentTestingProvider>,
    );
    return { router, queryClient };
  }

  async function open() {
    fireEvent.click(
      await screen.findByRole("button", { name: "Search in the chat" }),
    );
    const input = screen.getByRole("searchbox", { name: "Search in the chat" });
    expect(input).toHaveFocus();
    return input;
  }

  function output(name: string) {
    return screen.getByRole("status", { name }).textContent;
  }

  it("searches on Enter, jumps to the newest match and steps with wrapping", async () => {
    renderSearch();
    const input = await open();

    fireEvent.change(input, { target: { value: " dentist " } });
    fireEvent.keyDown(input, { key: "Enter" });

    expect(await screen.findByText("1 of 3")).toBeInTheDocument();
    expect(mocks.search).toHaveBeenCalledWith({
      scope: "main",
      query: "dentist",
    });
    expect(output("Jump")).toBe("c");
    fireEvent.click(screen.getByRole("button", { name: "Jumped" }));
    expect(output("Jump")).toBe("");

    fireEvent.keyDown(input, { key: "Enter" });
    expect(output("Jump")).toBe("b");
    expect(screen.getByText("2 of 3")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Jumped" }));

    fireEvent.click(screen.getByRole("button", { name: "Newer match" }));
    fireEvent.keyDown(input, { key: "Enter", shiftKey: true });
    expect(output("Current")).toBe("a");
    expect(screen.getByText("3 of 3")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Older match" }));
    expect(output("Current")).toBe("c");
  });

  it("jumps again when the current match leaves the results", async () => {
    const queryClient = renderSearch().queryClient;
    const input = await open();
    fireEvent.change(input, { target: { value: "dentist" } });
    fireEvent.keyDown(input, { key: "Enter" });
    await screen.findByText("1 of 3");
    fireEvent.click(screen.getByRole("button", { name: "Jumped" }));
    fireEvent.keyDown(input, { key: "Enter" });
    fireEvent.click(screen.getByRole("button", { name: "Jumped" }));
    expect(output("Current")).toBe("b");

    mocks.search.mockResolvedValue({ ids: ["c", "a"], total: 2 });
    await act(() => queryClient.invalidateQueries());

    expect(await screen.findByText("1 of 2")).toBeInTheDocument();
    expect(output("Jump")).toBe("c");
  });

  it("searches after a pause in typing", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      renderSearch();
      const input = await open();

      fireEvent.change(input, { target: { value: "dent" } });
      fireEvent.change(input, { target: { value: "dentist" } });
      await act(async () => {
        await vi.advanceTimersByTimeAsync(400);
      });

      expect(await screen.findByText("1 of 3")).toBeInTheDocument();
      expect(mocks.search).toHaveBeenCalledTimes(1);
      expect(mocks.search).toHaveBeenCalledWith({
        scope: "main",
        query: "dentist",
      });
    } finally {
      vi.useRealTimers();
    }
  });

  it("says when nothing matches", async () => {
    mocks.search.mockResolvedValue({ ids: [], total: 0 });
    renderSearch();
    const input = await open();

    fireEvent.change(input, { target: { value: "zzz" } });
    fireEvent.keyDown(input, { key: "Enter" });

    expect(await screen.findByText("No matches")).toBeInTheDocument();
    expect(output("Jump")).toBe("");
  });

  it("closes on Escape and returns the focus to the search button", async () => {
    const { router } = renderSearch();
    const input = await open();
    await expect.poll(() => router.history.length).toBe(2);

    fireEvent.keyDown(input, { key: "Escape" });

    const button = await screen.findByRole("button", {
      name: "Search in the chat",
    });
    expect(button).toHaveFocus();
    await expect
      .poll(() => router.history.location.state)
      .not.toHaveProperty("chatSearch");
  });

  it("closes on history back", async () => {
    const { router } = renderSearch();
    await open();
    await expect.poll(() => router.history.length).toBe(2);

    act(() => {
      router.history.back();
    });

    expect(
      await screen.findByRole("button", { name: "Search in the chat" }),
    ).toBeInTheDocument();
    expect(screen.queryByRole("searchbox")).toBeNull();
  });
});
