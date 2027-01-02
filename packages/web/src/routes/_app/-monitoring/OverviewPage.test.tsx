import {
  act,
  fireEvent,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vite-plus/test";

import type { ActivityOverviewDto } from "@/definitions/activity.defn";
import type { AgentLiveStatusDto } from "@/definitions/agentStatus.defn";

import { setNavigationState } from "../-chat/chatSession";
import {
  clearLiveStatus,
  liveStatusConnecting,
  LOST_AFTER_MS,
  receiveLiveStatus,
  STOPPED_SHOWN_MS,
} from "../-chat/liveStatusStore";
import { clearActivityViews } from "./activityViews";
import { OverviewPage } from "./OverviewPage";
import {
  activityEntry,
  ARCHIVED_THREAD_ID,
  renderMonitoring,
  showArchivedThread,
} from "./testUtils";
import { activityQueryKey } from "./useActivityStream";

const mocks = vi.hoisted(() => ({ overview: vi.fn() }));

vi.mock("@/lib/orpc", () => ({
  client: { activity: mocks },
  orpc: {
    chat: { threads: { queryOptions: () => ({ queryKey: ["threads"] }) } },
  },
}));

const connected = { lost: false, heardAt: undefined, reconnect: vi.fn() };

function overview(
  change: Partial<ActivityOverviewDto> = {},
): ActivityOverviewDto {
  return { failures: 0, warnings: 0, problems: [], work: [], ...change };
}

function agent(change: Partial<AgentLiveStatusDto> = {}): AgentLiveStatusDto {
  return {
    id: change.name ?? "flights",
    name: "flights",
    reporting: false,
    chat: null,
    title: "Comparing flights",
    step: "Checking prices",
    detail: null,
    startedAt: new Date(),
    ...change,
  };
}

function receive(agents: AgentLiveStatusDto[], working = false) {
  act(() => {
    receiveLiveStatus({ working, assistantChats: [], agents });
  });
}

const now = () => screen.getByRole("region", { name: "Now" });

describe("OverviewPage", () => {
  beforeEach(() => {
    mocks.overview.mockReset();
    mocks.overview.mockResolvedValue(overview());
  });

  afterEach(() => {
    vi.useRealTimers();
    clearLiveStatus();
    clearActivityViews();
    setNavigationState(undefined);
  });

  it("shows the assistant and agents with their archived thread and start", async () => {
    showArchivedThread("Kyoto trip");
    await renderMonitoring(OverviewPage, connected);
    receive(
      [
        agent({ chat: ARCHIVED_THREAD_ID }),
        agent({ name: "mail", title: "Sorting mail", step: null }),
      ],
      true,
    );

    const items = within(now()).getAllByRole("listitem");
    expect(items).toHaveLength(3);
    expect(items[1]?.textContent).toMatch(
      /Comparing flights.*Checking prices.*Thread: Kyoto trip.*Started just now/,
    );
    expect(
      within(now()).getByRole("link", { name: "Kyoto trip" }),
    ).toHaveAttribute("href", expect.stringContaining(ARCHIVED_THREAD_ID));
    expect(items[2]?.textContent).toMatch(/Sorting mail.*Working.*No thread/);
  });

  it("says when the assistant is idle", async () => {
    await renderMonitoring(OverviewPage, connected);
    receive([]);

    expect(now()).toHaveTextContent(
      "The assistant is not working on anything.",
    );
  });

  it("shows five of more than six agents until the user asks for all", async () => {
    await renderMonitoring(OverviewPage, connected);
    receive(
      Array.from({ length: 7 }, (_, index) =>
        agent({ name: `agent-${String(index)}` }),
      ),
    );

    expect(within(now()).getAllByRole("listitem")).toHaveLength(5);
    fireEvent.click(within(now()).getByRole("button", { name: "Show 2 more" }));
    expect(within(now()).getAllByRole("listitem")).toHaveLength(7);
  });

  function manyAgents(count: number) {
    return Array.from({ length: count }, (_, index) =>
      agent({
        name: `agent-${String(index)}`,
        chat: ARCHIVED_THREAD_ID,
        startedAt: new Date(index),
      }),
    );
  }

  it("keeps waiting results separate from the same agent's current work and count", async () => {
    showArchivedThread("Kyoto trip");
    await renderMonitoring(OverviewPage, connected);
    const result = agent({
      name: "agent-0",
      id: "agent-0:1",
      reporting: true,
      step: null,
      chat: ARCHIVED_THREAD_ID,
      title: "Earlier booking",
      startedAt: new Date(-1000),
    });
    receive([result, ...manyAgents(6)]);
    expect(within(now()).queryByRole("button")).not.toBeInTheDocument();
    expect(within(now()).getAllByRole("listitem")).toHaveLength(7);
    receive([result, ...manyAgents(7)]);
    expect(
      within(now()).getByRole("button", { name: "Show 2 more" }),
    ).toBeVisible();
    expect(within(now()).getAllByRole("listitem")).toHaveLength(6);
    expect(within(now()).getByText("Result on its way")).toBeVisible();
    const current = within(now()).getAllByRole("link")[1];
    act(() => {
      current?.focus();
    });
    receive(manyAgents(7));
    expect(current).toHaveFocus();
    expect(now()).not.toHaveTextContent("Earlier booking");
  });

  it("keeps the focused agent when another one passes the limit", async () => {
    showArchivedThread("Kyoto trip");
    await renderMonitoring(OverviewPage, connected);
    receive(manyAgents(6));
    const link = within(now()).getAllByRole("link").at(-1);
    act(() => {
      link?.focus();
    });
    receive(manyAgents(7));

    expect(link).toHaveFocus();
    expect(within(now()).getAllByRole("listitem")).toHaveLength(7);
  });

  it("returns focus to Now when the expanded list empties", async () => {
    await renderMonitoring(OverviewPage, connected);
    vi.useFakeTimers();
    receive(manyAgents(7));
    const button = within(now()).getByRole("button", { name: "Show 2 more" });
    act(() => {
      button.focus();
    });
    fireEvent.click(button);
    receive([]);
    act(() => {
      vi.advanceTimersByTime(STOPPED_SHOWN_MS * 3);
    });

    expect(now()).toHaveTextContent(
      "The assistant is not working on anything.",
    );
    expect(button).not.toBeInTheDocument();
    expect(now()).toContainElement(document.activeElement as HTMLElement);
  });

  it("says when the entries are old, and announces it once", async () => {
    const reconnect = vi.fn();
    await renderMonitoring(OverviewPage, {
      lost: true,
      heardAt: undefined,
      reconnect,
    });
    receive([]);

    expect(
      await screen.findByText(
        /No warnings or failures were logged in the last 7 days, as of/,
      ),
    ).toBeVisible();
    expect(screen.getAllByText(/Not connected\. Last updated/)).toHaveLength(2);
    expect(screen.getAllByRole("alert")).toHaveLength(1);
    const [retry] = screen.getAllByRole("button", { name: "Try again" });
    if (retry === undefined) throw new Error("missing retry button");
    fireEvent.click(retry);
    expect(reconnect).toHaveBeenCalledOnce();
  });

  it("keeps the entries when an update fails", async () => {
    mocks.overview.mockResolvedValue(
      overview({ work: [activityEntry(1, { text: "Finished" })] }),
    );
    const { queryClient } = await renderMonitoring(OverviewPage, connected);
    await screen.findByText("Finished");
    mocks.overview.mockRejectedValue(new Error("failed"));
    await act(() =>
      queryClient.invalidateQueries({ queryKey: activityQueryKey }),
    );

    expect(
      await screen.findAllByText(/Could not update\. Last updated/),
    ).toHaveLength(2);
    expect(screen.getByText("Finished")).toBeVisible();
    mocks.overview.mockResolvedValue(overview());
    const retry = within(
      screen.getByRole("region", { name: "Latest work" }),
    ).getByRole("button", { name: "Try again" });
    retry.focus();
    fireEvent.click(retry);
    await waitFor(() => {
      expect(retry).not.toBeInTheDocument();
    });
    expect(now()).toContainElement(document.activeElement as HTMLElement);
  });

  it("does not show old agents as current after the connection is lost", async () => {
    await renderMonitoring(OverviewPage, connected);
    vi.useFakeTimers();
    receive([agent()]);
    act(() => {
      liveStatusConnecting({ missed: true });
      vi.advanceTimersByTime(LOST_AFTER_MS);
    });

    expect(now().textContent).toMatch(/Not connected\. Last updated/);
    expect(now()).not.toHaveTextContent("Comparing flights");

    receive([agent({ step: "Booking" })]);
    expect(now()).toHaveTextContent("Booking");
  });

  it("keeps a stopped agent while the keyboard focus is on the list", async () => {
    showArchivedThread("Kyoto trip");
    await renderMonitoring(OverviewPage, connected);
    vi.useFakeTimers();
    receive([agent({ chat: ARCHIVED_THREAD_ID })]);
    const link = within(now()).getByRole("link", { name: "Kyoto trip" });
    act(() => {
      link.focus();
    });
    receive([]);
    act(() => {
      vi.advanceTimersByTime(STOPPED_SHOWN_MS * 3);
    });

    expect(within(now()).getByRole("listitem")).toHaveTextContent(
      "No longer working",
    );
    expect(link).toHaveFocus();
    act(() => {
      link.blur();
    });
    act(() => {
      vi.advanceTimersByTime(0);
    });
    expect(within(now()).queryByRole("listitem")).not.toBeInTheDocument();
  });

  it("shows the counts, the lists and links to Activity", async () => {
    mocks.overview.mockResolvedValue(
      overview({
        failures: 1,
        warnings: 6,
        problems: [activityEntry(2, { level: "failure", text: "Broken" })],
        work: [activityEntry(1, { text: "Finished" })],
      }),
    );
    await renderMonitoring(OverviewPage, connected);

    expect(
      await screen.findByRole("link", { name: "1 failure" }),
    ).toBeVisible();
    expect(screen.getByRole("link", { name: "Show all 7" })).toHaveAttribute(
      "href",
      expect.stringMatching(/level=warning.*range=7d/),
    );
    expect(
      screen.getByRole("link", { name: "Show all activity" }),
    ).toHaveAttribute("href", "/monitoring/activity");
    expect(
      within(screen.getByRole("list", { name: "Latest work" })).getByText(
        "Finished",
      ),
    ).toBeVisible();
  });

  it("returns the focus to the entry after its dialog closes", async () => {
    mocks.overview.mockResolvedValue(
      overview({ work: [activityEntry(1, { text: "Finished" })] }),
    );
    const { router } = await renderMonitoring(OverviewPage, connected);
    fireEvent.click(await screen.findByRole("button", { name: "Finished" }));
    await screen.findByRole("dialog", { name: "Activity entry" });
    act(() => {
      router.history.back();
    });

    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Finished" })).toHaveFocus();
    });
  });

  it("says that nothing went wrong only when the data loaded", async () => {
    mocks.overview.mockRejectedValueOnce(new Error("offline"));
    await renderMonitoring(OverviewPage, connected);
    expect(
      await screen.findByText("Could not load the warnings and failures."),
    ).toBeVisible();
    expect(screen.queryByText(/No warnings or failures/)).toBeNull();

    const [retry] = screen.getAllByRole("button", { name: "Try again" });
    if (retry === undefined) throw new Error("missing retry button");
    fireEvent.click(retry);
    expect(
      await screen.findByText(
        "No warnings or failures were logged in the last 7 days.",
      ),
    ).toBeVisible();
  });
});
