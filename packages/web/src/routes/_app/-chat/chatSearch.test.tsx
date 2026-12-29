import {
  onlineManager,
  QueryClient,
  QueryClientProvider,
} from "@tanstack/react-query";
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

import { matchIndex, stepMatch, useChatSearch } from "./chatSearch";
import {
  ChatSearchBar,
  ChatSearchButton,
  type OlderMatches,
  type SearchedChat,
} from "./ChatSearchBar";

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
    expect(stepMatch([], undefined, "older")).toBeUndefined();
  });

  it("continues from the place of a match that was moved away", () => {
    expect(stepMatch(["d", "a"], "b", "older")).toBe("a");
    expect(stepMatch(["d", "a"], "b", "newer")).toBe("d");
  });
});

describe("matchIndex", () => {
  it("starts at the newest match", () => {
    expect(matchIndex(["c", "b", "a"], undefined)).toBe(0);
    expect(matchIndex([], "a")).toBe(0);
  });

  it("keeps the place when the chosen match was moved away", () => {
    expect(matchIndex(["c", "b", "a"], "b")).toBe(1);
    expect(matchIndex(["c", "a"], "b")).toBe(1);
    expect(matchIndex(["c", "b"], "a")).toBe(1);
  });
});

describe("useChatSearch", () => {
  beforeEach(() => {
    mocks.search.mockResolvedValue({ ids: ["c", "b", "a"], total: 3 });
  });

  afterEach(() => {
    mocks.search.mockReset();
  });

  function renderSearch(
    options: { chat?: SearchedChat; older?: OlderMatches } = {},
  ) {
    const retryOlder = vi.fn<() => void>();
    function Probe() {
      const search = useChatSearch("main");
      return (
        <>
          {search.open ? (
            <ChatSearchBar
              search={search}
              main
              chat={options.chat ?? "ready"}
              older={options.older}
              onRetryOlder={retryOlder}
            />
          ) : (
            <ChatSearchButton search={search} main />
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
    return { router, queryClient, retryOlder };
  }

  async function open() {
    fireEvent.click(
      await screen.findByRole("button", { name: "Search in Main chat" }),
    );
    const input = screen.getByRole("searchbox", {
      name: "Search in Main chat",
    });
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

  it("keeps its place when the current match leaves the results", async () => {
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

    expect(await screen.findByText("2 of 2")).toBeInTheDocument();
    expect(output("Jump")).toBe("");
    expect(output("Current")).toBe("a");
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

    expect(
      await screen.findByText(/^No message in Main chat contains/u),
    ).toHaveTextContent(
      "No message in Main chat contains “zzz”. Threads are not searched.",
    );
    expect(output("Jump")).toBe("");
    expect(screen.getByRole("button", { name: "Older match" })).toHaveAttribute(
      "aria-disabled",
      "true",
    );
  });

  async function searchFor(value: string) {
    const input = await open();
    fireEvent.change(input, { target: { value } });
    fireEvent.keyDown(input, { key: "Enter" });
    return input;
  }

  it("offers another try after a failure and keeps the focus in the field", async () => {
    mocks.search.mockRejectedValueOnce(new Error("offline"));
    renderSearch();
    const input = await searchFor("dentist");

    expect(await screen.findByText("Search failed.")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));

    expect(input).toHaveFocus();
    expect(await screen.findByText("1 of 3")).toBeInTheDocument();
    expect(screen.queryByText("Search failed.")).toBeNull();
  });

  it("reports a failure when the browser is offline", async () => {
    onlineManager.setOnline(false);
    try {
      mocks.search.mockRejectedValue(new Error("offline"));
      renderSearch();
      await searchFor("dentist");

      expect(await screen.findByText("Search failed.")).toBeInTheDocument();
      expect(screen.queryByText(/^No message/u)).toBeNull();
    } finally {
      onlineManager.setOnline(true);
    }
  });

  it("tells an empty chat from a chat without matches", async () => {
    mocks.search.mockResolvedValue({ ids: [], total: 0 });
    renderSearch({ chat: "empty" });
    await searchFor("dentist");

    expect(
      await screen.findByText("Main chat has no messages to search yet."),
    ).toBeInTheDocument();
  });

  it("reports matches that still have to load", async () => {
    renderSearch({ older: "loading" });
    await searchFor("dentist");

    expect(
      await screen.findByText("Loading older messages…"),
    ).toBeInTheDocument();
  });

  it("offers another try when older messages did not load", async () => {
    const { retryOlder } = renderSearch({ older: "failed" });
    await searchFor("dentist");

    expect(
      await screen.findByText("Could not load older messages."),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(retryOlder).toHaveBeenCalledTimes(1);
  });

  it("says when only the newest matches are shown", async () => {
    mocks.search.mockResolvedValue({ ids: ["c", "b", "a"], total: 1200 });
    renderSearch();
    await searchFor("dentist");

    expect(
      await screen.findByText("Only the 3 newest of 1,200 matches are shown."),
    ).toBeInTheDocument();
  });

  it("closes on Escape and returns the focus to the search button", async () => {
    const { router } = renderSearch();
    const input = await open();
    await expect.poll(() => router.history.length).toBe(2);

    fireEvent.keyDown(input, { key: "Escape" });

    const button = await screen.findByRole("button", {
      name: "Search in Main chat",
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
      await screen.findByRole("button", { name: "Search in Main chat" }),
    ).toBeInTheDocument();
    expect(screen.queryByRole("searchbox")).toBeNull();
  });
});
