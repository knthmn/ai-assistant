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
import type { WatchDto } from "@/definitions/watch.defn";

import { WatchesSection } from "./WatchesSection";

const mocks = vi.hoisted(() => ({
  list: vi.fn(),
  delete: vi.fn(),
  retryNotion: vi.fn(),
  dismissNotion: vi.fn(),
}));
vi.mock("@/lib/orpc", () => ({ client: { watch: mocks } }));
vi.mock("@tanstack/react-router", () => ({
  Link: ({
    children,
    to,
    search,
    hash,
  }: {
    children: ReactNode;
    to: string;
    search?: { oauth: string };
    hash?: string;
  }) => (
    <a
      href={`${to}${search ? `?oauth=${search.oauth}` : ""}${hash ? `#${hash}` : ""}`}
    >
      {children}
    </a>
  ),
}));

const invoices = {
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
} satisfies WatchDto;
const trips = {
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
} satisfies WatchDto;

const comments: WatchDto = {
  ...invoices,
  id: "three",
  name: "Launch questions",
  event: "notion.comment",
  connection: {
    id: "2",
    ref: "notion/1",
    name: "Project notes",
    provider: "notion",
    account: "Example workspace",
  },
  filters: {
    page: { id: "12345678-1234-4234-8234-123456789abc", name: "Checklist" },
  },
  instruction: "Summarize questions.",
};
const pageUrl = "https://app.notion.com/p/12345678123442348234123456789abc";
const connectionUrl = "/settings/accounts?oauth=connected#connection-2";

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
    expect(
      await screen.findByText(/new mail, Notion comments or page edits/),
    ).toBeVisible();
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
    await screen.findByText(/Ask the assistant to watch for new mail/);
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.queryByText("Invoices")).toBeNull();
  });
  it("shows the instruction only in the details and deletes after a failure", async () => {
    show([invoices]);
    fireEvent.click(await screen.findByRole("button", { name: "Invoices" }));
    const dialog = within(await screen.findByRole("dialog"));
    expect(dialog.getByText("Note the amount.")).toBeVisible();
    expect(
      dialog.getByRole("link", { name: invoices.connection.account }),
    ).toHaveAttribute(
      "href",
      "/settings/accounts?oauth=connected#connection-1",
    );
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
  it("finds Notion pages, event types and connection names across pages of mail watches", async () => {
    show([
      ...Array.from({ length: 38 }, (_, index) => ({
        ...invoices,
        id: String(index),
      })),
      comments,
      { ...comments, id: "four", name: "Budget", event: "notion.edit" },
    ]);
    const search = await screen.findByRole("searchbox");
    expect(screen.queryByText(comments.name)).toBeNull();
    for (const value of ["checklist", "project notes"]) {
      fireEvent.change(search, { target: { value } });
      expect(screen.getByText("New comments on Checklist")).toBeVisible();
      expect(screen.getByText("Page edits on Checklist")).toBeVisible();
    }
    fireEvent.change(search, { target: { value: "page edits" } });
    expect(screen.queryByText(comments.name)).toBeNull();
    fireEvent.click(screen.getByText("Budget"));
    const dialog = within(await screen.findByRole("dialog"));
    expect(
      dialog.getByText(/Content and property changes by people/),
    ).toBeVisible();
  });

  it("links the page and connection and explains what deleting a comment watch keeps", async () => {
    show([comments]);
    fireEvent.click(await screen.findByText(comments.name));
    const dialog = within(await screen.findByRole("dialog"));
    expect(dialog.getByText(comments.instruction)).toBeVisible();
    expect(
      dialog.getByText(/Includes replies and inline comments by people/),
    ).toBeVisible();
    expect(dialog.getByRole("link", { name: "Checklist" })).toHaveAttribute(
      "href",
      pageUrl,
    );
    expect(dialog.getByRole("link", { name: "Project notes" })).toHaveAttribute(
      "href",
      connectionUrl,
    );
    fireEvent.click(dialog.getByRole("button", { name: "Delete watch" }));
    const confirm = await screen.findByRole("alertdialog");
    expect(confirm).toHaveTextContent(
      "Pending matches are lost. The page and subscription stay in Notion.",
    );
    expect(mocks.delete).not.toHaveBeenCalled();
    mocks.list.mockResolvedValue({ watches: [], sources: [] });
    fireEvent.click(
      within(confirm).getByRole("button", { name: "Delete watch" }),
    );
    expect(await screen.findByText("Watch deleted.")).toBeVisible();
    expect(mocks.delete).toHaveBeenCalledWith({ id: comments.id });
  });

  it.each([
    ["setup", "Paused. Set up watches again."],
    ["read", "Paused. Read is off."],
    ["signin", "Paused. Replace the Notion token."],
  ] as const)(
    "opens the affected connection for %s",
    async (problem, message) => {
      show([{ ...comments, problem }]);
      expect(await screen.findByText(message)).toBeVisible();
      expect(
        screen.getByRole("link", { name: "Open connection" }),
      ).toHaveAttribute("href", connectionUrl);
    },
  );

  it.each([
    ["page", "page sharing in Notion", pageUrl],
    ["comments", "Notion", "https://app.notion.com/developers/connections"],
  ] as const)(
    "rechecks %s access and refreshes the watch after a failure or success",
    async (problem, label, url) => {
      show([{ ...comments, problem }]);
      expect(await screen.findByRole("link", { name: label })).toHaveAttribute(
        "href",
        url,
      );
      mocks.retryNotion.mockRejectedValueOnce(new ORPCError("INVALID_WATCH"));
      fireEvent.click(screen.getByRole("button", { name: "Retry" }));
      expect(
        await screen.findByText(/Could not resume the watch/),
      ).toBeVisible();
      expect(mocks.list).toHaveBeenCalledTimes(2);
      expect(mocks.retryNotion).toHaveBeenCalledWith({ id: comments.id });
      mocks.list.mockResolvedValue({ watches: [comments], sources: [] });
      fireEvent.click(screen.getByRole("button", { name: "Retry" }));
      await waitFor(() => {
        expect(screen.queryByRole("button", { name: "Retry" })).toBeNull();
      });
      expect(screen.queryByText(/Could not resume/)).toBeNull();
    },
  );

  it("announces a watch removed during an access check", async () => {
    show([{ ...comments, problem: "page" }]);
    const retry = await screen.findByRole("button", { name: "Retry" });
    mocks.retryNotion.mockRejectedValueOnce(new ORPCError("WATCH_NOT_FOUND"));
    mocks.list.mockResolvedValue({ watches: [], sources: [] });
    fireEvent.click(retry);
    expect(
      await screen.findByText("This watch was deleted in the meantime."),
    ).toBeVisible();
    await waitFor(() => {
      expect(screen.queryByText(comments.name)).toBeNull();
    });
  });

  it("dismisses a missed change without trying to resume or delete the watch", async () => {
    show([{ ...comments, problem: "missed" }]);
    expect(
      await screen.findByRole("link", { name: "Check the page" }),
    ).toHaveAttribute("href", pageUrl);
    fireEvent.click(screen.getByText(comments.name));
    const dialog = within(await screen.findByRole("dialog"));
    mocks.list.mockResolvedValue({ watches: [comments], sources: [] });
    fireEvent.click(dialog.getByRole("button", { name: "Dismiss" }));
    await waitFor(() => {
      expect(dialog.queryByRole("button", { name: "Dismiss" })).toBeNull();
    });
    expect(mocks.dismissNotion).toHaveBeenCalledWith({ id: comments.id });
    expect(mocks.retryNotion).not.toHaveBeenCalled();
    expect(mocks.delete).not.toHaveBeenCalled();
  });
});
