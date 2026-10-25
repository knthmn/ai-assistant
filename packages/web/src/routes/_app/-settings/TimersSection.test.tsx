import { ORPCError } from "@orpc/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { ComponentTestingProvider } from "@/components/testUtils";
import type { TimerDto } from "@/definitions/timer.defn";

import { TimersSection } from "./TimersSection";

const mocks = vi.hoisted(() => ({
  list: vi.fn(),
  delete: vi.fn(),
}));

vi.mock("@/lib/orpc", () => ({ client: { timer: mocks } }));

vi.mock("@tanstack/react-router", () => ({
  Link: ({ children }: { children: ReactNode }) => <a href="/">{children}</a>,
}));

const daily: TimerDto = {
  id: "timer-1",
  note: "Send the daily summary",
  kind: "cron",
  cron: "0 8 * * *",
  localAt: null,
  nextRunAt: new Date("2026-07-02T06:00:00Z"),
  timeZone: "Europe/Berlin",
  createdAt: new Date("2026-07-01T05:00:00Z"),
};

const once: TimerDto = {
  id: "timer-2",
  note: `Call the dentist about the appointment that was moved, and ask whether there is a slot next week\nThe number is in /workspace/contacts.md.`,
  kind: "once",
  cron: null,
  localAt: "2026-07-03T09:30",
  nextRunAt: new Date("2026-07-03T07:30:00Z"),
  timeZone: "Europe/Berlin",
  createdAt: new Date("2026-07-01T05:00:00Z"),
};

let queryClient: QueryClient;

function wrapper({ children }: { children: ReactNode }) {
  return (
    <ComponentTestingProvider>
      <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
    </ComponentTestingProvider>
  );
}

async function findTimer(name: string | RegExp) {
  return within(await screen.findByRole("article", { name }));
}

describe("TimersSection", () => {
  beforeEach(() => {
    for (const mock of Object.values(mocks)) mock.mockReset();
    queryClient = new QueryClient({
      defaultOptions: {
        queries: { retry: false },
        mutations: { retry: false },
      },
    });
  });

  it("explains an empty timer list", async () => {
    mocks.list.mockResolvedValue([]);
    render(<TimersSection />, { wrapper });

    expect(await screen.findByText(/There are no timers\./)).toBeVisible();
  });

  it("shows each timer with its schedule and next run in its time zone", async () => {
    mocks.list.mockResolvedValue([daily, once]);
    render(<TimersSection />, { wrapper });

    const recurring = await findTimer("Send the daily summary");
    expect(recurring.getByText("0 8 * * *")).toBeVisible();
    expect(recurring.getByText("Repeats")).toBeVisible();
    expect(
      recurring.getByText("Thursday, July 2, 2026 at 8:00 AM"),
    ).toHaveAttribute("datetime", "2026-07-02T06:00:00.000Z");
    expect(recurring.getByText(/^Next run /)).toBeVisible();
    expect(recurring.getByText("Europe/Berlin")).toBeVisible();

    const single = await findTimer(/^Call the dentist about the appointment/);
    expect(single.getByRole("heading", { level: 3 }).textContent).toHaveLength(
      80,
    );
    expect(
      single.getByText(/The number is in \/workspace\/contacts\.md\./),
    ).toBeVisible();
    expect(single.getByText("Once")).toBeVisible();
    expect(single.getByText("Friday, July 3, 2026 at 9:30 AM")).toBeVisible();
  });

  it("shows the next run relative to now", async () => {
    vi.useFakeTimers({
      now: new Date("2026-07-01T06:00:00Z"),
      toFake: ["Date"],
    });
    try {
      mocks.list.mockResolvedValue([daily]);
      render(<TimersSection />, { wrapper });

      const item = await findTimer("Send the daily summary");
      expect(item.getByText("Next run in 1 day")).toBeVisible();
    } finally {
      vi.useRealTimers();
    }
  });

  it("deletes a timer and announces it", async () => {
    mocks.list.mockResolvedValueOnce([daily]);
    mocks.list.mockResolvedValue([]);
    mocks.delete.mockResolvedValue(undefined);
    render(<TimersSection />, { wrapper });

    const item = await findTimer("Send the daily summary");
    fireEvent.click(
      item.getByRole("button", { name: "Actions for Send the daily summary" }),
    );
    fireEvent.click(
      await screen.findByRole("menuitem", { name: "Delete timer" }),
    );
    const dialog = await screen.findByRole("alertdialog");
    expect(
      within(dialog).getByText("Delete the timer “Send the daily summary”?"),
    ).toBeVisible();
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Delete timer" }),
    );

    await waitFor(() => {
      expect(mocks.delete).toHaveBeenCalledWith({ id: "timer-1" });
    });
    const status = (await screen.findByText("Timer deleted.")).parentElement;
    expect(status).toHaveAttribute("role", "status");
    expect(status).toHaveFocus();
    expect(await screen.findByText(/There are no timers\./)).toBeVisible();
  });

  it("announces a timer that was already deleted", async () => {
    mocks.list.mockResolvedValueOnce([daily]);
    mocks.list.mockResolvedValue([]);
    mocks.delete.mockRejectedValue(
      new ORPCError("TIMER_NOT_FOUND", { status: 404 }),
    );
    render(<TimersSection />, { wrapper });

    const item = await findTimer("Send the daily summary");
    fireEvent.click(
      item.getByRole("button", { name: "Actions for Send the daily summary" }),
    );
    fireEvent.click(
      await screen.findByRole("menuitem", { name: "Delete timer" }),
    );
    const dialog = await screen.findByRole("alertdialog");
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Delete timer" }),
    );

    const status = (
      await screen.findByText("This timer was deleted in the meantime.")
    ).parentElement;
    expect(status).toHaveFocus();
  });

  it("shows a failed delete", async () => {
    mocks.list.mockResolvedValue([daily]);
    mocks.delete.mockRejectedValue(new Error("offline"));
    render(<TimersSection />, { wrapper });

    const item = await findTimer("Send the daily summary");
    fireEvent.click(
      item.getByRole("button", { name: "Actions for Send the daily summary" }),
    );
    fireEvent.click(
      await screen.findByRole("menuitem", { name: "Delete timer" }),
    );
    const dialog = await screen.findByRole("alertdialog");
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Delete timer" }),
    );

    const feedback = await item.findByText(
      "Could not delete the timer. Try again.",
    );
    expect(feedback.closest("p")).toHaveFocus();
  });

  it("retries a failed timer list", async () => {
    mocks.list.mockRejectedValueOnce(new Error("offline"));
    render(<TimersSection />, { wrapper });

    expect(
      await screen.findByText("Could not load the timers. Try again."),
    ).toBeVisible();
    mocks.list.mockResolvedValue([daily]);
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await findTimer("Send the daily summary")).toBeDefined();
  });
});
