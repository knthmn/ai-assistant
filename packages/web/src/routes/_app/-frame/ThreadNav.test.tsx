import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  RouterProvider,
} from "@tanstack/react-router";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import { ComponentTestingProvider } from "@/components/testUtils";
import type { ThreadSummaryDto } from "@/definitions/thread.defn";

import { clearChatSession, setNavigationState } from "../-chat/chatSession";
import { threadsOptions } from "../-chat/chatView";
import { receiveLiveStatus } from "../-chat/liveStatusStore";
import { ThreadNav } from "./ThreadNav";
import { ThreadNavigation } from "./ThreadNavigation";
import { ThreadSwitcher } from "./ThreadSwitcher";

const thread: ThreadSummaryDto = {
  id: "0198f2a0-0000-7000-8000-0000000000aa",
  title: "Trip to Kyoto",
  createdAt: new Date(0),
  archivedAt: null,
  messageCount: 1,
  firstMessageId: null,
  lastMessageId: null,
  lastMessageAt: null,
  readUpToId: null,
  unread: false,
};

function renderNav(queryClient: QueryClient, current?: string) {
  const root = createRootRoute();
  const page = createRoute({
    getParentRoute: () => root,
    path: current === undefined ? "/" : "/threads/$threadId",
    component: () => (
      <ThreadNavigation>
        {current !== undefined && <ThreadSwitcher>Current</ThreadSwitcher>}
        <ThreadNav />
      </ThreadNavigation>
    ),
  });
  const router = createRouter({
    routeTree: root.addChildren([page]),
    history: createMemoryHistory({
      initialEntries: [current === undefined ? "/" : `/threads/${current}`],
    }),
  });
  render(
    <ComponentTestingProvider>
      <QueryClientProvider client={queryClient}>
        <RouterProvider router={router} />
      </QueryClientProvider>
    </ComponentTestingProvider>,
  );
}

function summary(
  title: string,
  other?: Partial<ThreadSummaryDto>,
): ThreadSummaryDto {
  return { ...thread, title, id: crypto.randomUUID(), ...other };
}

describe("ThreadNav", () => {
  afterEach(() => {
    cleanup();
    clearChatSession();
    vi.unstubAllGlobals();
    Reflect.deleteProperty(Element.prototype, "scrollIntoView");
  });

  it("lists the threads that the query loaded", async () => {
    const queryClient = new QueryClient();
    queryClient.setQueryData(threadsOptions.queryKey, [thread]);
    renderNav(queryClient);

    expect(
      await screen.findByRole("link", { name: "Trip to Kyoto" }),
    ).toBeInTheDocument();
  });

  it("offers to try again when the threads did not load", async () => {
    const queryClient = new QueryClient();
    await queryClient
      .query({
        ...threadsOptions,
        queryFn: () => Promise.reject(new Error("offline")),
        retry: false,
      })
      .catch(() => undefined);
    renderNav(queryClient);

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Could not load the threads.",
    );
    expect(
      screen.getByRole("button", { name: "Try again" }),
    ).toBeInTheDocument();
  });

  it("shows loading and an empty state with a way to start a thread", async () => {
    renderNav(new QueryClient());
    expect(
      await screen.findByRole("status", { name: /Loading threads/ }),
    ).toBeInTheDocument();
    act(() => {
      setNavigationState({ mainUnread: false, threads: [] });
    });
    expect(screen.getByText("No threads yet.")).toBeVisible();
    expect(
      screen.getByRole("link", { name: "Start a thread" }),
    ).toHaveAttribute("href", "/threads/new");
  });

  it("keeps activity order within groups and archived work out of the open count", async () => {
    const both = summary("Both", { unread: true });
    const work = summary("In progress");
    const archived = summary("Old", { archivedAt: new Date() });
    const unread = summary("New", { unread: true });
    setNavigationState({
      mainUnread: false,
      threads: [thread, archived, both, unread, work, summary("Notes")],
    });
    receiveLiveStatus({
      working: false,
      assistantChats: [],
      agents: [archived, work, both, work].map(({ id }, index) => ({
        id: String(index),
        name: String(index),
        reporting: id === both.id,
        title: "Comparing flights",
        chat: id,
        startedAt: new Date(0),
        step: null,
        detail: null,
      })),
    });
    Element.prototype.scrollIntoView = vi.fn();
    vi.stubGlobal("matchMedia", () => ({
      matches: true,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    }));
    renderNav(new QueryClient(), both.id);
    expect(
      await screen.findByRole("button", {
        name: /2 other new or working threads/,
      }),
    ).toBeVisible();
    expect(
      await screen.findByRole("heading", { name: "New or working 3" }),
    ).toBeVisible();
    const rows = within(screen.getByRole("list")).getAllByRole("link");
    expect(rows.map((row) => row.textContent.trim())).toEqual([
      "Both",
      "New",
      "In progress",
      "Trip to Kyoto",
      "Notes",
    ]);
    expect(rows[0]).toHaveAccessibleName("Both Working, unread");
    expect(rows[1]).toHaveAccessibleName("New Unread");
    expect(rows[2]).toHaveAccessibleName("In progress Working");
    expect(rows.filter((row) => row.tabIndex === 0)).toHaveLength(1);
    expect(screen.queryByRole("link", { name: /Old/ })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Archived threads 1" }));
    expect(screen.getByRole("link", { name: "Old Working" })).toBeVisible();
    expect(
      screen.queryByRole("link", { name: /Both/ }),
    ).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Back to open/ }));
    expect(screen.getByRole("link", { name: /Both/ })).toBeVisible();
  });

  it("finds titles across the open and archived lists above ten threads", async () => {
    const threads = [
      ...Array.from({ length: 9 }, (_, i) => summary(`Notes ${String(i)}`)),
      thread,
    ];
    setNavigationState({ mainUnread: false, threads });
    renderNav(new QueryClient());
    expect(
      await screen.findByRole("link", { name: thread.title }),
    ).toBeVisible();
    expect(screen.queryByRole("searchbox")).not.toBeInTheDocument();
    act(() => {
      setNavigationState({
        mainUnread: false,
        threads: [
          ...threads,
          summary("Kyoto fares", { archivedAt: new Date() }),
        ],
      });
    });
    const search = screen.getByRole("searchbox", {
      name: "Find a thread by title",
    });
    fireEvent.change(search, { target: { value: "  kYoTO  " } });
    expect(within(screen.getByRole("list")).getAllByRole("link")).toHaveLength(
      2,
    );
    expect(screen.getByRole("heading", { name: "Archived 1" })).toBeVisible();
    fireEvent.change(search, { target: { value: "No such topic" } });
    expect(screen.getByText(/No thread title contains/)).toBeVisible();
    expect(
      screen.queryByRole("link", { name: thread.title }),
    ).not.toBeInTheDocument();
  });

  it("distinguishes similar titles and unnamed threads without shortening their accessible names", async () => {
    const common =
      "Heating survey: room by room heat loss, radiator sizes and the outdoor unit, ";
    const title = `${common}first visit in October`;
    setNavigationState({
      mainUnread: false,
      threads: [
        summary(title, { unread: true }),
        summary(`${common}second visit in December`),
        summary(""),
        summary("", { createdAt: new Date(3600000) }),
      ],
    });
    renderNav(new QueryClient());
    const link = await screen.findByRole("link", { name: `${title} Unread` });
    expect(link).toHaveAttribute("title", title);
    expect(
      screen.getByText("Heating survey: room… first visit in October"),
    ).toBeVisible();
    expect(
      screen.getByText("Heating survey: room… second visit in December"),
    ).toBeVisible();
    const unnamed = screen.getAllByRole("link", {
      name: /Unnamed thread Started/,
    });
    expect(unnamed).toHaveLength(2);
    expect(unnamed[0]?.textContent).not.toBe(unnamed[1]?.textContent);
  });

  it("does not shorten two different titles to the same label", async () => {
    const threads = ["north", "south"].flatMap((direction) =>
      [1, 2].map((part) =>
        summary(
          `Weekly garden survey for the ${direction} plot in the old town, part ${String(part)}`,
        ),
      ),
    );
    setNavigationState({ mainUnread: false, threads });
    renderNav(new QueryClient());
    const list = await screen.findByRole("list");
    for (const direction of ["north", "south"]) {
      for (const part of [1, 2]) {
        expect(
          within(list).getByText(`Weekly garde… ${direction}… ${String(part)}`),
        ).toBeVisible();
      }
    }
  });

  it("keeps original titles if even the extra detail is ambiguous", async () => {
    const threads = ["a", "b"].flatMap((plot) =>
      ["c", "d"].flatMap((place) =>
        [1, 2].map((part) =>
          summary(
            `Weekly garden survey for the plot ${plot} in the old town near ${place} river side, part ${String(part)}`,
          ),
        ),
      ),
    );
    setNavigationState({ mainUnread: false, threads });
    renderNav(new QueryClient());
    const list = await screen.findByRole("list");
    for (const { title } of threads)
      expect(within(list).getByText(title)).not.toHaveClass("sr-only");
  });
});
