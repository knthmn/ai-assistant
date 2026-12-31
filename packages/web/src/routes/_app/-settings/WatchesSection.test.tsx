import { ORPCError } from "@orpc/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, within } from "@testing-library/react";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { ComponentTestingProvider } from "@/components/testUtils";
import type { WatchDto } from "@/definitions/watch.defn";

import { WatchesSection } from "./WatchesSection";

const mocks = vi.hoisted(() => ({ list: vi.fn(), delete: vi.fn() }));
vi.mock("@/lib/orpc", () => ({ client: { watch: mocks } }));
vi.mock("@tanstack/react-router", () => ({
  Link: ({ children, to }: { children: ReactNode; to: string }) => (
    <a href={to}>{children}</a>
  ),
}));

const invoices: WatchDto = {
  id: "one",
  name: "Invoices",
  event: "mail.new",
  connection: {
    id: "1",
    ref: "google/1",
    provider: "google",
    account: "sam@example.com",
  },
  filters: {
    folders: [{ name: "Inbox" }],
    from: ["a.example", "b.example", "c.example"],
    to: [],
    subject: ["invoice"],
  },
  instruction: "Note the amount.",
  problem: null,
  lastMatchAt: null,
  createdAt: new Date(),
};
const trips: WatchDto = {
  ...invoices,
  id: "two",
  name: "Trips",
  filters: {
    folders: [{ name: "Travel", missing: true }],
    from: [],
    to: [],
    subject: [],
  },
  problem: "folder",
  lastMatchAt: new Date(Date.now() - 3 * 60 * 60 * 1000),
};

function show(watches: WatchDto[]) {
  mocks.list.mockResolvedValue({ watches, sources: [] });
  render(
    <ComponentTestingProvider>
      <QueryClientProvider client={new QueryClient()}>
        <WatchesSection />
      </QueryClientProvider>
    </ComponentTestingProvider>,
  );
}

describe("WatchesSection", () => {
  beforeEach(() => {
    vi.resetAllMocks();
  });

  it("explains an empty list", async () => {
    show([]);
    expect(await screen.findByText(/There are no watches\./)).toBeVisible();
  });

  it("lists problems first with their fix and the last match", async () => {
    show([invoices, trips]);
    await screen.findByText("Invoices");
    const [first, second] = screen
      .getAllByRole("listitem")
      .map((item) => within(item));
    expect(first?.getByText("Travel")).toBeVisible();
    expect(
      first?.getByText("Paused. The folder Travel was deleted."),
    ).toBeVisible();
    expect(first?.getByText("Last match 3 hours ago")).toBeVisible();
    expect(
      first?.getAllByRole("link", { name: "Talk to the assistant" })[0],
    ).toHaveAttribute("href", "/");
    expect(
      second?.getByText(
        'Inbox, from a.example, b.example and 1 more, subject has "invoice"',
      ),
    ).toBeVisible();
    expect(second?.getByText("No matches yet")).toBeVisible();
    expect(second?.queryByRole("link")).toBeNull();
  });

  it("finds a hidden folder and shows the whole selection and deletion rule", async () => {
    show([
      ...Array.from({ length: 10 }, (_, i) => ({ ...invoices, id: String(i) })),
      {
        ...trips,
        problem: null,
        filters: {
          ...trips.filters,
          folders: [
            { name: "Other" },
            { name: "Spam", kind: "spam" },
            { name: "Trash", kind: "trash" },
            { name: "Vancouver" },
          ],
        },
      },
    ]);
    fireEvent.change(await screen.findByRole("searchbox"), {
      target: { value: "vancouver" },
    });
    expect(screen.getByText("Spam, Trash and 2 more")).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Trips" }));
    const dialog = within(await screen.findByRole("dialog"));
    expect(dialog.getByText("Other, Spam, Trash, or Vancouver")).toBeVisible();
    expect(
      dialog.getByText("Includes mail deleted after delivery."),
    ).toBeVisible();
  });

  it("names a lost folder without saying that the remaining folder paused", async () => {
    show([
      {
        ...trips,
        filters: {
          ...trips.filters,
          folders: [...trips.filters.folders, ...invoices.filters.folders],
        },
      },
    ]);
    expect(
      await screen.findByText("Deleted folder: Travel. Inbox is active."),
    ).toBeVisible();
  });

  it("identifies deleted folders even while Read is off", async () => {
    show([{ ...trips, problem: "read" }]);
    fireEvent.click(await screen.findByRole("button", { name: "Trips" }));
    const dialog = within(await screen.findByRole("dialog"));
    expect(dialog.getByText("Deleted folders")).toBeVisible();
    expect(dialog.getByText("Travel")).toBeVisible();
  });

  it("shows repeated check failures without asking the user to reconnect", async () => {
    show([{ ...invoices, problem: "check" }]);
    const message =
      "Mail checks keep failing. The app will retry automatically.";
    await screen.findByText(message);
    expect(screen.queryByRole("link", { name: "Open connection" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Invoices" }));
    const dialog = within(await screen.findByRole("dialog"));
    expect(dialog.getByText(message)).toBeVisible();
  });
  it("closes the dialog and removes the watch even if reloading fails", async () => {
    show([invoices]);
    fireEvent.click(await screen.findByRole("button", { name: "Invoices" }));
    const dialog = within(await screen.findByRole("dialog"));
    fireEvent.click(dialog.getByRole("button", { name: "Delete watch" }));
    const confirm = within(await screen.findByRole("alertdialog"));
    mocks.list.mockRejectedValue(new Error("offline"));
    fireEvent.click(confirm.getByRole("button", { name: "Delete watch" }));
    await screen.findByText("Watch deleted.");
    expect(screen.getByRole("status")).toHaveFocus();
    await screen.findByText(/There are no watches/);
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.queryByText("Invoices")).toBeNull();
  });
  it("shows the instruction only in the details and deletes after a failure", async () => {
    show([invoices]);
    fireEvent.click(await screen.findByRole("button", { name: "Invoices" }));
    const dialog = within(await screen.findByRole("dialog"));
    expect(dialog.getByText("Note the amount.")).toBeVisible();
    expect(
      dialog.getByText("a.example, b.example, or c.example"),
    ).toBeVisible();

    const remove = async () => {
      fireEvent.click(dialog.getByRole("button", { name: "Delete watch" }));
      const confirm = within(await screen.findByRole("alertdialog"));
      expect(
        confirm.getByText("Mail in the account is not changed."),
      ).toBeVisible();
      fireEvent.click(confirm.getByRole("button", { name: "Delete watch" }));
    };
    mocks.delete.mockRejectedValueOnce(new Error("offline"));
    await remove();
    expect(
      await screen.findByText("Could not delete the watch. Try again."),
    ).toBeVisible();

    mocks.delete.mockRejectedValueOnce(new ORPCError("WATCH_NOT_FOUND"));
    mocks.list.mockResolvedValue({ watches: [], sources: [] });
    await remove();
    expect(
      await screen.findByText("This watch was deleted in the meantime."),
    ).toBeVisible();
  });
});
