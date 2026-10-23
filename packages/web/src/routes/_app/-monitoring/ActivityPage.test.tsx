import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { type ReactNode, useState } from "react";
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vite-plus/test";

import { ComponentTestingProvider } from "@/components/testUtils";
import {
  ACTIVITY_SEARCH_MAX_LENGTH,
  type ActivityDto,
  type ActivityEventDto,
  type ActivityLevel,
} from "@/definitions/activity.defn";

import { type ActivityFilters, ActivityPage } from "./ActivityPage";

const mocks = vi.hoisted(() => ({
  list: vi.fn(),
  search: vi.fn(),
  stream: vi.fn(),
}));

vi.mock("@/lib/orpc", () => ({ client: { activity: mocks } }));

const entries: ActivityDto[] = [
  {
    id: "019b0000-0000-7000-8000-000000000003",
    level: "failure",
    text: "Could not process the bill.",
    createdAt: new Date("2026-01-03T12:30:00Z"),
  },
  {
    id: "019b0000-0000-7000-8000-000000000002",
    level: "warning",
    text: "Added the bill, but could not archive it.",
    createdAt: new Date("2026-01-02T12:30:00Z"),
  },
  {
    id: "019b0000-0000-7000-8000-000000000001",
    level: "verbose",
    text: "Read **Receipt** from [the provider](https://example.com). ![scan](https://example.com/scan.png)",
    createdAt: new Date("2026-01-01T12:30:00Z"),
  },
];

let queryClient: QueryClient;

function controlledStream() {
  let push: ((event: ActivityEventDto) => void) | undefined;
  mocks.stream.mockImplementation(
    (_input: undefined, options: { signal: AbortSignal }) => {
      const queue: ActivityEventDto[] = [];
      let wake: (() => void) | undefined;
      push = (event) => {
        queue.push(event);
        wake?.();
      };
      options.signal.addEventListener("abort", () => wake?.(), { once: true });
      async function* events() {
        while (!options.signal.aborted) {
          const next = queue.shift();
          if (next !== undefined) {
            yield next;
            continue;
          }
          await new Promise<void>((resolve) => {
            wake = resolve;
          });
        }
      }
      return Promise.resolve(events());
    },
  );
  return {
    push: (event: ActivityEventDto) => {
      push?.(event);
    },
  };
}

function quietStream(_input: undefined, options: { signal: AbortSignal }) {
  async function* events() {
    await new Promise<void>((resolve) => {
      if (options.signal.aborted) resolve();
      else
        options.signal.addEventListener(
          "abort",
          () => {
            resolve();
          },
          { once: true },
        );
    });
    if (!options.signal.aborted) yield { type: "changed" as const };
  }
  return Promise.resolve(events());
}

function renderPage(
  initial: Partial<ActivityFilters> = {},
  onFiltersChange = vi.fn(),
) {
  function Harness() {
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
  }

  return render(<Harness />, {
    wrapper: ({ children }: { children: ReactNode }) => (
      <ComponentTestingProvider>
        <QueryClientProvider client={queryClient}>
          {children}
        </QueryClientProvider>
      </ComponentTestingProvider>
    ),
  });
}

function page(items: ActivityDto[], hasMore = false) {
  return { entries: items, hasMore };
}

function entry(index: number) {
  const value = entries[index];
  if (value === undefined) throw new Error("missing test entry");
  return value;
}

describe("ActivityPage", () => {
  beforeEach(() => {
    for (const mock of Object.values(mocks)) mock.mockReset();
    queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    mocks.list.mockResolvedValue(page([]));
    mocks.search.mockResolvedValue([]);
    mocks.stream.mockImplementation(quietStream);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("shows loading and explains an empty feed", async () => {
    let resolveList: ((value: ReturnType<typeof page>) => void) | undefined;
    mocks.list.mockReturnValue(
      new Promise((resolve) => {
        resolveList = resolve;
      }),
    );
    renderPage();

    expect(screen.getByText("Loading activity…")).toBeVisible();
    act(() => {
      resolveList?.(page([]));
    });
    expect(
      await screen.findByText(/Activity appears after the assistant completes/),
    ).toHaveTextContent(
      "To also see routine details, choose “Detail and above”.",
    );
    expect(screen.queryByRole("link")).not.toBeInTheDocument();
  });

  it("renders entries as rows with time, level and message columns", async () => {
    vi.useFakeTimers({
      toFake: ["Date"],
      now: new Date("2026-06-01T12:00:00Z"),
    });
    mocks.list.mockResolvedValue(
      page([
        entry(0),
        { ...entry(1), createdAt: new Date("2025-01-02T12:30:00Z") },
      ]),
    );
    renderPage();

    const table = await screen.findByRole("table", {
      name: "Activity entries",
    });
    expect(
      within(table)
        .getAllByRole("columnheader")
        .map((header) => header.textContent),
    ).toEqual(["Time", "Level", "Message"]);
    const row = within(table).getByRole("row", { name: /^Failed / });
    const cells = within(row).getAllByRole("cell");
    expect(within(row).getByRole("rowheader")).toContainElement(
      row.querySelector("time"),
    );
    expect(cells[1]).toHaveTextContent("Failed");
    expect(cells[2]).toHaveTextContent("Could not process the bill.");
    const time = row.querySelector("time");
    expect(time).toHaveAttribute("title", expect.stringMatching(/2026/));
    expect(time?.textContent).toBe("Jan 3");
    expect(time?.querySelector("span")).toHaveTextContent("3");
    expect(time?.querySelector("span")).toHaveClass("min-w-[2ch]");
    const older = within(table)
      .getByRole("row", { name: /^Warning / })
      .querySelector("time");
    expect(older?.textContent).toContain("2025");
  });

  it("renders Markdown, level labels and full dates", async () => {
    mocks.list.mockResolvedValue(page(entries));
    renderPage({ minLevel: "verbose" });

    const table = await screen.findByRole("table", {
      name: "Activity entries",
    });
    expect(within(table).getByText("Detail")).toBeVisible();
    expect(within(table).getByText("Warning")).toBeVisible();
    expect(within(table).getByText("Failed")).toBeVisible();
    expect(within(table).getByText("Receipt").tagName).toBe("STRONG");
    expect(within(table).getByText("scan")).toBeVisible();
    expect(within(table).queryByRole("img")).not.toBeInTheDocument();
    expect(
      within(table).getByRole("link", { name: "the provider" }),
    ).toHaveAttribute("target", "_blank");
    expect(table.querySelector("time")).toHaveAttribute(
      "datetime",
      "2026-01-03T12:30:00.000Z",
    );
  });

  it("changes the URL-backed minimum level filter", async () => {
    const onFiltersChange = vi.fn();
    mocks.list.mockImplementation((input: { minLevel: ActivityLevel }) =>
      Promise.resolve(
        page(input.minLevel === "verbose" ? entries : entries.slice(0, 2)),
      ),
    );
    renderPage(undefined, onFiltersChange);
    await screen.findByText("Could not process the bill.");
    expect(screen.getByLabelText("Minimum level")).toHaveValue("info");
    expect(screen.queryByText("Detail")).not.toBeInTheDocument();

    fireEvent.change(screen.getByLabelText("Minimum level"), {
      target: { value: "verbose" },
    });
    expect(await screen.findByText("Detail")).toBeVisible();
    expect(onFiltersChange).toHaveBeenLastCalledWith({
      minLevel: "verbose",
      range: undefined,
    });

    fireEvent.change(screen.getByLabelText("Minimum level"), {
      target: { value: "failure" },
    });
    await waitFor(() => {
      expect(mocks.list).toHaveBeenLastCalledWith({
        cursor: undefined,
        minLevel: "failure",
      });
    });
    expect(onFiltersChange).toHaveBeenLastCalledWith({
      minLevel: "failure",
      range: undefined,
    });
  });

  it("changes the URL-backed time range and sends since", async () => {
    vi.useFakeTimers({
      toFake: ["Date"],
      now: new Date("2026-01-10T12:00:00Z"),
    });
    const onFiltersChange = vi.fn();
    mocks.list.mockResolvedValue(page([entry(0)]));
    renderPage({ minLevel: "failure" }, onFiltersChange);
    await screen.findByText("Could not process the bill.");
    expect(mocks.list).toHaveBeenLastCalledWith({
      cursor: undefined,
      minLevel: "failure",
      since: undefined,
    });
    expect(screen.getByLabelText("Time range")).toHaveValue("");

    mocks.list.mockResolvedValue(page([]));
    fireEvent.change(screen.getByLabelText("Time range"), {
      target: { value: "24h" },
    });

    expect(onFiltersChange).toHaveBeenLastCalledWith({
      minLevel: "failure",
      range: "24h",
    });
    await waitFor(() => {
      expect(mocks.list).toHaveBeenLastCalledWith({
        cursor: undefined,
        minLevel: "failure",
        since: new Date("2026-01-09T12:00:00Z"),
      });
    });
    expect(
      await screen.findByText(
        "No activity at this level in this time range. Choose a lower minimum level or a longer time range.",
      ),
    ).toBeVisible();

    fireEvent.change(screen.getByLabelText("Minimum level"), {
      target: { value: "info" },
    });
    expect(
      await screen.findByText(
        "No activity in this time range. Choose a longer time range or all time.",
      ),
    ).toBeVisible();
    expect(onFiltersChange).toHaveBeenLastCalledWith({
      minLevel: "info",
      range: "24h",
    });
  });

  it.each([
    ["1h", "2026-01-10T11:00:00Z"],
    ["7d", "2026-01-03T12:00:00Z"],
    ["30d", "2025-12-11T12:00:00Z"],
  ] as const)(
    "sends since for the %s range to list and search",
    async (range, since) => {
      vi.useFakeTimers({
        toFake: ["Date"],
        now: new Date("2026-01-10T12:00:00Z"),
      });
      renderPage({ range });
      await screen.findByText(/No activity in this time range/);
      expect(mocks.list).toHaveBeenLastCalledWith({
        cursor: undefined,
        minLevel: "info",
        since: new Date(since),
      });
      expect(screen.getByLabelText("Time range")).toHaveValue(range);

      fireEvent.change(screen.getByLabelText("Search activity"), {
        target: { value: "bill" },
      });
      fireEvent.submit(screen.getByRole("search"));
      await waitFor(() => {
        expect(mocks.search).toHaveBeenLastCalledWith({
          text: "bill",
          minLevel: undefined,
          since: new Date(since),
        });
      });
    },
  );

  it("debounces private search text and includes Detail matches", async () => {
    mocks.search.mockResolvedValue([entries[2]]);
    renderPage();
    await screen.findByText(/Activity appears after/);

    fireEvent.change(screen.getByLabelText("Search activity"), {
      target: { value: "  receipt subject  " },
    });
    await act(() => new Promise((resolve) => setTimeout(resolve, 250)));
    expect(mocks.search).not.toHaveBeenCalled();

    expect(await screen.findByText("Detail")).toBeVisible();
    expect(mocks.search).toHaveBeenCalledWith({
      text: "receipt subject",
      minLevel: undefined,
    });
    expect(
      screen.getByText("Search also includes Detail entries."),
    ).toBeVisible();
  });

  it("applies the minimum level to search and explains no matches", async () => {
    renderPage({ minLevel: "warning" });
    await screen.findByText(/No activity at this level/);

    fireEvent.change(screen.getByLabelText("Search activity"), {
      target: { value: "electric bill" },
    });
    fireEvent.submit(screen.getByRole("search"));

    expect(
      await screen.findByText(
        "No activity matches “electric bill”. Change the words, minimum level or time range.",
      ),
    ).toBeVisible();
    expect(mocks.search).toHaveBeenCalledWith({
      text: "electric bill",
      minLevel: "warning",
    });
  });

  it("returns to the paged feed when search is cleared", async () => {
    mocks.list.mockResolvedValue(page([entry(0)]));
    mocks.search.mockResolvedValue([entry(2)]);
    renderPage();
    await screen.findByText("Could not process the bill.");

    const search = screen.getByLabelText("Search activity");
    fireEvent.change(search, { target: { value: "receipt" } });
    fireEvent.submit(screen.getByRole("search"));
    expect(await screen.findByText("Detail")).toBeVisible();

    fireEvent.change(search, { target: { value: "" } });
    expect(
      await screen.findByText("Could not process the bill."),
    ).toBeVisible();
    expect(screen.queryByText("Detail")).not.toBeInTheDocument();
  });

  it("loads older activity without replacing newer entries", async () => {
    mocks.list.mockImplementation((input: { cursor?: string }) =>
      Promise.resolve(
        input.cursor === undefined
          ? page([entry(0)], true)
          : page([entry(1)], false),
      ),
    );
    renderPage();
    await screen.findByText("Could not process the bill.");

    fireEvent.click(
      screen.getByRole("button", { name: "Load older activity" }),
    );

    expect(
      await screen.findByText("Added the bill, but could not archive it."),
    ).toBeVisible();
    expect(screen.getByText("Could not process the bill.")).toBeVisible();
    await waitFor(() => {
      expect(screen.getByRole("row", { name: /^Warning / })).toHaveFocus();
    });
    expect(
      screen.queryByRole("button", { name: "Load older activity" }),
    ).not.toBeInTheDocument();
    expect(mocks.list).toHaveBeenLastCalledWith({
      cursor: entries[0]?.id,
      minLevel: "info",
    });
  });

  it("moves the focus to the same older entry again after a view change", async () => {
    queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false, gcTime: 0 } },
    });
    mocks.list.mockImplementation((input: { cursor?: string }) =>
      Promise.resolve(
        input.cursor === undefined
          ? page([entry(0)], true)
          : page([entry(1)], false),
      ),
    );
    renderPage();
    await screen.findByText("Could not process the bill.");
    fireEvent.click(
      screen.getByRole("button", { name: "Load older activity" }),
    );
    await waitFor(() => {
      expect(screen.getByRole("row", { name: /^Warning / })).toHaveFocus();
    });

    fireEvent.change(screen.getByLabelText("Minimum level"), {
      target: { value: "verbose" },
    });
    await waitFor(() => {
      expect(mocks.list).toHaveBeenLastCalledWith({
        cursor: undefined,
        minLevel: "verbose",
      });
    });
    fireEvent.change(screen.getByLabelText("Minimum level"), {
      target: { value: "info" },
    });
    const button = await screen.findByRole("button", {
      name: "Load older activity",
    });
    expect(
      screen.queryByText("Added the bill, but could not archive it."),
    ).not.toBeInTheDocument();
    button.focus();

    fireEvent.click(button);

    await waitFor(() => {
      expect(screen.getByRole("row", { name: /^Warning / })).toHaveFocus();
    });
  });

  it("keeps the focus on the button when older activity fails to load", async () => {
    mocks.list.mockImplementation((input: { cursor?: string }) =>
      input.cursor === undefined
        ? Promise.resolve(page([entry(0)], true))
        : Promise.reject(new Error("offline")),
    );
    renderPage();
    await screen.findByText("Could not process the bill.");
    const button = screen.getByRole("button", { name: "Load older activity" });
    button.focus();

    fireEvent.click(button);

    expect(
      await screen.findByText("Could not load older activity. Try again."),
    ).toHaveAttribute("role", "status");
    expect(button).toHaveFocus();
  });

  it("invalidates the active feed after a live activity signal", async () => {
    const connection = controlledStream();
    renderPage();
    await screen.findByText(/Activity appears after/);
    expect(mocks.list).toHaveBeenCalledTimes(1);

    act(() => {
      connection.push({ type: "changed" });
    });

    await waitFor(() => {
      expect(mocks.list).toHaveBeenCalledTimes(2);
    });
  });

  it("refreshes the feed when the live stream is ready", async () => {
    const connection = controlledStream();
    renderPage();
    await screen.findByText(/Activity appears after/);
    mocks.list.mockResolvedValue(page([entry(0)]));

    act(() => {
      connection.push({ type: "ready", latestId: null });
    });

    expect(
      await screen.findByText("Could not process the bill."),
    ).toBeVisible();
    expect(mocks.list).toHaveBeenCalledTimes(2);
  });

  it("announces the result after a filter or search change", async () => {
    mocks.list.mockImplementation((input: { minLevel: ActivityLevel }) =>
      Promise.resolve(
        page(input.minLevel === "verbose" ? entries : entries.slice(0, 2)),
      ),
    );
    mocks.search.mockResolvedValue([entry(2)]);
    renderPage();
    await screen.findByText("Could not process the bill.");
    const summary = screen
      .getAllByRole("status")
      .find((element) => element.classList.contains("sr-only"));
    expect(summary).toBeEmptyDOMElement();

    fireEvent.change(screen.getByLabelText("Minimum level"), {
      target: { value: "verbose" },
    });
    await waitFor(() => {
      expect(summary).toHaveTextContent("3 activity entries shown.");
    });

    fireEvent.change(screen.getByLabelText("Search activity"), {
      target: { value: "receipt" },
    });
    fireEvent.submit(screen.getByRole("search"));
    await waitFor(() => {
      expect(summary).toHaveTextContent("1 activity entry matches “receipt”.");
    });

    mocks.search.mockResolvedValue([]);
    fireEvent.change(screen.getByLabelText("Search activity"), {
      target: { value: "nothing" },
    });
    fireEvent.submit(screen.getByRole("search"));
    await waitFor(() => {
      expect(summary).toHaveTextContent("No activity matches “nothing”.");
    });
  });

  it("replaces the announced summary when the same result repeats", async () => {
    mocks.list.mockResolvedValue(page(entries.slice(0, 2)));
    renderPage();
    await screen.findByText("Could not process the bill.");
    const summary = screen
      .getAllByRole("status")
      .find((element) => element.classList.contains("sr-only"));
    const level = screen.getByLabelText("Minimum level");

    fireEvent.change(level, { target: { value: "warning" } });
    await waitFor(() => {
      expect(summary).toHaveTextContent("2 activity entries shown.");
    });
    const first = summary?.firstElementChild;

    fireEvent.change(level, { target: { value: "info" } });
    await waitFor(() => {
      expect(summary?.firstElementChild).not.toBe(first);
    });
    expect(summary).toHaveTextContent("2 activity entries shown.");
    expect(first).not.toBeInTheDocument();
  });

  it("does not send search text over the length limit", async () => {
    renderPage();
    await screen.findByText(/Activity appears after/);
    const search = screen.getByLabelText("Search activity");
    const text = "x".repeat(ACTIVITY_SEARCH_MAX_LENGTH + 1);

    fireEvent.change(search, { target: { value: text } });
    fireEvent.submit(screen.getByRole("search"));
    await act(() => new Promise((resolve) => setTimeout(resolve, 400)));

    expect(mocks.search).not.toHaveBeenCalled();
    expect(search).toHaveValue(text);
    expect(search).toHaveAttribute("aria-invalid", "true");
    expect(search).toHaveAccessibleDescription(
      "Use at most 500 characters to search activity.",
    );

    fireEvent.change(search, { target: { value: "x".repeat(10) } });
    expect(search).not.toHaveAttribute("aria-invalid");
    await waitFor(() => {
      expect(mocks.search).toHaveBeenCalledWith({
        text: "x".repeat(10),
        minLevel: undefined,
      });
    });
  });

  it("renders entry headings below the page headings and relative links as text", async () => {
    mocks.list.mockResolvedValue(
      page([{ ...entry(0), text: "# Bill\n\nSee [notes](notes/bill.md)." }]),
    );
    renderPage();

    const table = await screen.findByRole("table", {
      name: "Activity entries",
    });
    expect(
      within(table).getByRole("heading", { level: 3, name: "Bill" }),
    ).toBeVisible();
    expect(within(table).queryByRole("link")).not.toBeInTheDocument();
    expect(within(table).getByText("notes/bill.md").tagName).toBe("CODE");
  });

  it.each<[ActivityLevel, string, string | undefined]>([
    ["verbose", "Detail", undefined],
    ["info", "Info", "true"],
    ["warning", "Warning", "true"],
    ["failure", "Failed", "true"],
  ])(
    "names the %s level without relying on color",
    async (level, label, iconHidden) => {
      mocks.list.mockResolvedValue(page([{ ...entry(0), level }]));
      renderPage({ minLevel: "verbose" });

      const table = await screen.findByRole("table", {
        name: "Activity entries",
      });
      const badge = within(table).getByText(label);
      expect(badge).toBeVisible();
      expect(badge.querySelector("svg")?.getAttribute("aria-hidden")).toBe(
        iconHidden,
      );
      expect(
        within(table).getByRole("row", { name: new RegExp(`^${label} `) }),
      ).toBeVisible();
    },
  );
});
