import {
  act,
  fireEvent,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { useState } from "react";
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vite-plus/test";

import { chooseOption } from "@/components/testUtils";
import {
  ACTIVITY_SEARCH_MAX_LENGTH,
  type ActivityDto,
} from "@/definitions/activity.defn";

import { setNavigationState } from "../-chat/chatSession";
import { type ActivityFilters, ActivityPage } from "./ActivityPage";
import { clearActivityViews } from "./activityViews";
import {
  activityEntry,
  ARCHIVED_THREAD_ID,
  renderMonitoring,
  showArchivedThread,
} from "./testUtils";
import { activityQueryKey } from "./useActivityStream";

const mocks = vi.hoisted(() => ({
  list: vi.fn(),
  search: vi.fn(),
}));

vi.mock("@/lib/orpc", () => ({
  client: { activity: mocks },
  orpc: {
    chat: { threads: { queryOptions: () => ({ queryKey: ["threads"] }) } },
  },
}));

const connected = {
  lost: false,
  heardAt: undefined,
  reconnect: vi.fn(),
};

const page = (entries: ActivityDto[], hasMore = false) => ({
  entries,
  hasMore,
});

function renderPage(
  initial: Partial<ActivityFilters> = {},
  onFiltersChange = vi.fn(),
  connection = connected,
) {
  return renderMonitoring(function Harness() {
    const [filters, setFilters] = useState<ActivityFilters>({
      minLevel: "info",
      range: undefined,
      ...initial,
    });
    return (
      <ActivityPage
        {...filters}
        onFiltersChange={(next) => {
          onFiltersChange(next);
          setFilters(next);
        }}
      />
    );
  }, connection);
}

function scrollTo(top: number) {
  const body = document.querySelector<HTMLElement>("[data-page-body]");
  if (body === null) throw new Error("missing page body");
  body.scrollTop = top;
  fireEvent.scroll(body);
  return body;
}

function find(text: string) {
  fireEvent.change(screen.getByRole("textbox", { name: "Find in activity" }), {
    target: { value: text },
  });
  fireEvent.submit(screen.getByRole("search"));
}

describe("ActivityPage", () => {
  beforeEach(() => {
    for (const mock of Object.values(mocks)) mock.mockReset();
    connected.reconnect.mockReset();
    mocks.list.mockResolvedValue(page([]));
    mocks.search.mockResolvedValue([]);
  });

  afterEach(() => {
    clearActivityViews();
    setNavigationState(undefined);
    vi.useRealTimers();
  });

  it("groups entries by day and shows the first line, level and time", async () => {
    vi.useFakeTimers({
      toFake: ["Date"],
      now: new Date("2026-01-03T18:00:00Z"),
    });
    mocks.list.mockResolvedValue(
      page([
        activityEntry(3, {
          level: "failure",
          text: "**Could not** pay\n\nMore detail",
        }),
        activityEntry(2),
        activityEntry(1, { createdAt: new Date("2026-01-02T12:00:00Z") }),
        activityEntry(0, { createdAt: new Date("2025-06-02T12:00:00Z") }),
      ]),
    );
    await renderPage();

    const today = await screen.findByRole("region", { name: "Today" });
    const row = within(today).getByRole("button", { name: "Could not pay" });
    expect(row).toHaveAccessibleDescription(/^Failed /);
    expect(within(today).getByText("More detail")).toBeInTheDocument();
    expect(
      within(today).getByRole("button", { name: "Entry 2" }).closest("li")
        ?.textContent,
    ).not.toMatch(/Failed|Warning|Skipped/);
    expect(
      within(screen.getByRole("region", { name: "Yesterday" })).getByText(
        "Entry 1",
      ),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("region", { name: /June|Jun .*2025/ }),
    ).toBeVisible();
    expect(mocks.list).toHaveBeenCalledWith({
      cursor: undefined,
      limit: 20,
      minLevel: "info",
      since: undefined,
    });
  });

  it("shows the thread, No thread, or nothing for older entries", async () => {
    showArchivedThread("Kyoto trip");
    mocks.list.mockResolvedValue(
      page([
        activityEntry(3, {
          threadId: ARCHIVED_THREAD_ID,
          threadRecorded: true,
        }),
        activityEntry(2, { threadRecorded: true }),
        activityEntry(1),
      ]),
    );
    await renderPage();

    const row = (name: string) => screen.getByRole("button", { name });
    await screen.findByText("Entry 3");
    expect(row("Entry 3")).toHaveAccessibleDescription(/Thread: Kyoto trip/);
    expect(row("Entry 2")).toHaveAccessibleDescription(/No thread/);
    expect(row("Entry 1")).not.toHaveAccessibleDescription(/thread/i);
  });

  it("opens an entry, and Back closes it with the focus on its row", async () => {
    mocks.list.mockResolvedValue(
      page([activityEntry(1, { text: "Title\n\nThe **full** text" })]),
    );
    const { router } = await renderPage();
    const row = await screen.findByRole("button", { name: "Title" });
    fireEvent.click(row);

    const dialog = await screen.findByRole("dialog", {
      name: "Activity entry",
    });
    expect(within(dialog).getByText("full").tagName).toBe("STRONG");

    act(() => {
      router.history.back();
    });
    await waitFor(() => {
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    });
    expect(router.state.location.pathname).toBe("/");
    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Title" })).toHaveFocus();
    });
  });

  it("closes an entry through the history", async () => {
    mocks.list.mockResolvedValue(page([activityEntry(1)]));
    const { router } = await renderPage();
    const back = vi.spyOn(router.history, "back");
    fireEvent.click(await screen.findByRole("button", { name: "Entry 1" }));
    const dialog = await screen.findByRole("dialog");
    const [close] = within(dialog).getAllByRole("button", { name: "Close" });
    if (close === undefined) throw new Error("missing close button");
    fireEvent.click(close);

    await waitFor(() => {
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    });
    expect(back).toHaveBeenCalledOnce();
  });

  it("restores the search, page and reading position after Back from another page", async () => {
    const matches = Array.from({ length: 25 }, (_, index) =>
      activityEntry(index),
    );
    mocks.search.mockResolvedValue(matches);
    const { router } = await renderPage();
    await screen.findByText(/No completed work/, { selector: "p.min-w-0" });
    find("entry");
    fireEvent.click(await screen.findByRole("button", { name: "Next" }));
    expect(await screen.findByText("Entry 24")).toBeVisible();
    scrollTo(180);

    await act(() => router.navigate({ to: "/other" as never }));
    await screen.findByText("Other page");
    act(() => {
      router.history.back();
    });

    expect(await screen.findByText("Entry 24")).toBeVisible();
    expect(
      screen.getByRole("textbox", { name: "Find in activity" }),
    ).toHaveValue("entry");
    expect(
      document.querySelector<HTMLElement>("[data-page-body]")?.scrollTop,
    ).toBe(180);
  });

  it("adds new entries at the top while the user is at the top", async () => {
    mocks.list.mockResolvedValue(page([activityEntry(1)]));
    const { queryClient } = await renderPage();
    await screen.findByText("Entry 1");

    mocks.list.mockResolvedValue(page([activityEntry(2), activityEntry(1)]));
    await act(() =>
      queryClient.invalidateQueries({ queryKey: activityQueryKey }),
    );

    expect(await screen.findByText("Entry 2")).toBeVisible();
    expect(
      screen.queryByRole("button", { name: "Show new entries" }),
    ).not.toBeInTheDocument();
  });

  it("keeps the list still while the user reads further down", async () => {
    mocks.list.mockResolvedValue(page([activityEntry(1)]));
    const { queryClient } = await renderPage();
    await screen.findByText("Entry 1");
    const body = scrollTo(300);

    mocks.list.mockResolvedValue(page([activityEntry(2), activityEntry(1)]));
    await act(() =>
      queryClient.invalidateQueries({ queryKey: activityQueryKey }),
    );

    const show = await screen.findByRole("button", {
      name: "Show new entries",
    });
    expect(screen.queryByText("Entry 2")).not.toBeInTheDocument();
    fireEvent.click(show);
    expect(await screen.findByText("Entry 2")).toBeVisible();
    expect(body.scrollTop).toBe(0);
    expect(screen.getByRole("region", { name: "Activity" })).toHaveFocus();
    expect(show).not.toBeInTheDocument();
  });

  it("keeps the list still while an entry is open", async () => {
    mocks.list.mockResolvedValue(page([activityEntry(1)]));
    const { queryClient, router } = await renderPage();
    fireEvent.click(await screen.findByRole("button", { name: "Entry 1" }));
    await screen.findByRole("dialog");

    mocks.list.mockResolvedValue(page([activityEntry(2), activityEntry(1)]));
    await act(() =>
      queryClient.invalidateQueries({ queryKey: activityQueryKey }),
    );
    await screen.findByText("Show new entries");
    expect(screen.queryByText("Entry 2")).not.toBeInTheDocument();

    act(() => {
      router.history.back();
    });
    expect(
      await screen.findByRole("button", { name: "Show new entries" }),
    ).toBeVisible();
    expect(screen.queryByText("Entry 2")).not.toBeInTheDocument();
  });

  it("pages through older entries", async () => {
    mocks.list.mockImplementation((input: { cursor?: string }) =>
      Promise.resolve(
        input.cursor === undefined
          ? page([activityEntry(2)], true)
          : page([activityEntry(1)]),
      ),
    );
    await renderPage();
    await screen.findByText("Entry 2");
    fireEvent.click(screen.getByRole("button", { name: "Older" }));

    expect(await screen.findByText("Entry 1")).toBeVisible();
    expect(screen.queryByText("Entry 2")).not.toBeInTheDocument();
    expect(screen.getByText("Page 2")).toBeVisible();
    expect(mocks.list).toHaveBeenCalledWith({
      cursor: activityEntry(2).id,
      limit: 20,
      minLevel: "info",
      since: undefined,
    });
    expect(screen.getByRole("region", { name: "Activity" })).toHaveFocus();

    fireEvent.click(screen.getByRole("button", { name: "Newer" }));
    expect(await screen.findByText("Entry 2")).toBeVisible();
  });

  it("offers new entries on an older page", async () => {
    let entries = [activityEntry(2)];
    mocks.list.mockImplementation((input: { cursor?: string }) =>
      Promise.resolve(
        input.cursor === undefined
          ? page(entries, true)
          : page([activityEntry(1)]),
      ),
    );
    const { queryClient } = await renderPage();
    await screen.findByText("Entry 2");
    fireEvent.click(screen.getByRole("button", { name: "Older" }));
    await screen.findByText("Entry 1");
    expect(screen.queryByText("Show new entries")).not.toBeInTheDocument();

    entries = [activityEntry(3), activityEntry(2)];
    await act(() =>
      queryClient.invalidateQueries({ queryKey: activityQueryKey }),
    );
    const show = await screen.findByRole("button", {
      name: "Show new entries",
    });
    expect(screen.getByText("Entry 1")).toBeVisible();
    fireEvent.click(show);

    expect(await screen.findByText("Entry 3")).toBeVisible();
    expect(screen.queryByText("Show new entries")).not.toBeInTheDocument();
  });

  it("keeps the entries and offers a retry when an update fails", async () => {
    mocks.list.mockResolvedValue(page([activityEntry(1)]));
    const { queryClient } = await renderPage();
    await screen.findByText("Entry 1");
    mocks.list.mockRejectedValue(new Error("failed"));
    await act(() =>
      queryClient.invalidateQueries({ queryKey: activityQueryKey }),
    );

    expect(
      await screen.findByText(/Could not update\. Last updated/),
    ).toBeVisible();
    expect(screen.getByText("Entry 1")).toBeVisible();
    mocks.list.mockResolvedValue(page([activityEntry(1)]));
    const retry = screen.getByRole("button", { name: "Try again" });
    retry.focus();
    fireEvent.click(retry);
    await waitFor(() => {
      expect(screen.queryByText(/Could not update/)).not.toBeInTheDocument();
    });
    expect(screen.getByRole("region", { name: "Activity" })).toHaveFocus();
  });

  it("does not search skipped entries and offers to include them", async () => {
    const onFiltersChange = vi.fn();
    mocks.search.mockImplementation((input: { minLevel: string }) =>
      Promise.resolve(
        input.minLevel === "verbose"
          ? [activityEntry(1, { level: "verbose", text: "Read the receipt" })]
          : [],
      ),
    );
    await renderPage({}, onFiltersChange);
    await screen.findByText(/No completed work/, { selector: "p.min-w-0" });
    find("receipt");

    expect(
      await screen.findByText(
        /No entry matches “receipt”\. Skipped entries were not searched\./,
        { selector: "p.min-w-0" },
      ),
    ).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Include skipped" }));

    expect(
      await screen.findByRole("button", { name: "Read the receipt" }),
    ).toHaveAccessibleDescription(/^Skipped /);
    expect(onFiltersChange).toHaveBeenLastCalledWith({
      minLevel: "verbose",
      range: undefined,
    });
  });

  it("changes the level and time filters and clears them", async () => {
    vi.useFakeTimers({
      toFake: ["Date"],
      now: new Date("2026-01-10T12:00:00Z"),
    });
    const onFiltersChange = vi.fn();
    await renderPage({}, onFiltersChange);
    await chooseOption("Show", "Failures only");
    await chooseOption("Time", "Last 24 hours");

    await waitFor(() => {
      expect(mocks.list).toHaveBeenLastCalledWith({
        cursor: undefined,
        limit: 20,
        minLevel: "failure",
        since: new Date("2026-01-09T12:00:00Z"),
      });
    });
    fireEvent.click(
      await screen.findByRole("button", { name: "Clear filters" }),
    );
    expect(onFiltersChange).toHaveBeenLastCalledWith({
      minLevel: "info",
      range: undefined,
    });
  });

  it("does not send search text over the length limit", async () => {
    await renderPage();
    const input = await screen.findByRole("textbox", {
      name: "Find in activity",
    });
    find("x".repeat(ACTIVITY_SEARCH_MAX_LENGTH + 1));
    await act(() => new Promise((resolve) => setTimeout(resolve, 400)));

    expect(mocks.search).not.toHaveBeenCalled();
    expect(input).toHaveAccessibleDescription("Use at most 500 characters.");
  });

  it("offers a retry when the activity does not load", async () => {
    mocks.list.mockRejectedValueOnce(new Error("offline"));
    await renderPage();
    expect(
      await screen.findByText("Could not load the activity."),
    ).toBeVisible();

    mocks.list.mockResolvedValue(page([activityEntry(1)]));
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByText("Entry 1")).toBeVisible();
    expect(connected.reconnect).toHaveBeenCalledOnce();
  });

  it("keeps the entries and says when they were updated while not connected", async () => {
    mocks.list.mockResolvedValue(page([activityEntry(1)]));
    await renderPage({}, vi.fn(), { ...connected, lost: true });

    expect(await screen.findByText("Entry 1")).toBeVisible();
    expect(screen.getByRole("alert").textContent).toMatch(
      /Not connected\. Last updated/,
    );
  });
});
