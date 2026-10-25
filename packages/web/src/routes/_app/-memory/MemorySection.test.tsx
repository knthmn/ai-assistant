import { ORPCError } from "@orpc/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { ComponentTestingProvider } from "@/components/testUtils";
import type { MemoryEntryDto } from "@/definitions/memory.defn";

import { MemorySection } from "./MemorySection";

const mocks = vi.hoisted(() => ({
  list: vi.fn(),
  updateNote: vi.fn(),
  delete: vi.fn(),
}));

vi.mock("@/lib/orpc", () => ({ client: { memory: mocks } }));

vi.mock("@tanstack/react-router", () => ({
  Link: ({ children }: { children: ReactNode }) => <a href="/">{children}</a>,
}));

const note: MemoryEntryDto = {
  id: "1",
  content: "Likes green tea",
  pinned: false,
  createdAt: new Date(2026, 0, 1),
  updatedAt: new Date(2026, 0, 1),
};

let queryClient: QueryClient;

function wrapper({ children }: { children: ReactNode }) {
  return (
    <ComponentTestingProvider>
      <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
    </ComponentTestingProvider>
  );
}

async function chooseAction(text: string, action: string) {
  fireEvent.click(screen.getByRole("button", { name: `Actions for ${text}` }));
  fireEvent.click(await screen.findByRole("menuitem", { name: action }));
}

async function findNote(text: string) {
  const content = await screen.findByText(text);
  const item = content.closest("article");
  if (item === null) throw new Error("no article");
  return within(item);
}

describe("MemorySection", () => {
  beforeEach(() => {
    for (const mock of Object.values(mocks)) mock.mockReset();
    queryClient = new QueryClient({
      defaultOptions: {
        queries: { retry: false },
        mutations: { retry: false },
      },
    });
  });

  it("explains an empty memory", async () => {
    mocks.list.mockResolvedValue({ entries: [], pinnedLength: 0 });
    render(<MemorySection />, { wrapper });

    expect(
      await screen.findByText(/The assistant has no notes yet\./),
    ).toBeVisible();
    expect(
      screen.getByRole("link", { name: "Talk to the assistant" }),
    ).toBeVisible();
  });

  it("shows a load error and retries", async () => {
    mocks.list.mockRejectedValueOnce(new Error("offline"));
    render(<MemorySection />, { wrapper });

    expect(
      await screen.findByText("Could not load the memory. Try again."),
    ).toBeVisible();
    mocks.list.mockResolvedValueOnce({ entries: [note], pinnedLength: 0 });
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByText("Likes green tea")).toBeVisible();
  });

  it("shows notes and the pinned budget", async () => {
    mocks.list.mockResolvedValue({
      entries: [{ ...note, pinned: true }],
      pinnedLength: 1234,
    });
    render(<MemorySection />, { wrapper });

    const item = await findNote("Likes green tea");
    expect(item.getByText("Pinned")).toBeVisible();
    expect(item.getByText(/^Updated /)).toBeVisible();
    expect(
      screen.getByText("Pinned notes use 1,234 of 4,000 characters."),
    ).toBeVisible();
  });

  it("names the note menu with the start of the note", async () => {
    const long = {
      ...note,
      id: "2",
      content: `${"word ".repeat(20)}\nsecond line`,
    };
    mocks.list.mockResolvedValue({ entries: [note, long], pinnedLength: 0 });
    render(<MemorySection />, { wrapper });

    await findNote("Likes green tea");
    expect(
      screen.getByRole("button", { name: "Actions for Likes green tea" }),
    ).toBeVisible();
    expect(
      screen.getByRole("button", {
        name: `Actions for ${"word ".repeat(8).trimEnd()}…`,
      }),
    ).toBeVisible();
  });

  it("announces the character count after typing, not on open", async () => {
    mocks.list.mockResolvedValue({ entries: [note], pinnedLength: 0 });
    const { container } = render(<MemorySection />, { wrapper });
    const item = await findNote("Likes green tea");
    await chooseAction("Likes green tea", "Edit note");
    vi.useFakeTimers();
    try {
      const live = () => container.querySelector('[aria-live="polite"]');

      act(() => {
        vi.advanceTimersByTime(1000);
      });
      expect(live()).toHaveTextContent("");

      fireEvent.change(item.getByLabelText("Note"), {
        target: { value: "Likes green teas" },
      });
      act(() => {
        vi.advanceTimersByTime(300);
      });
      expect(live()).toHaveTextContent("");
      act(() => {
        vi.advanceTimersByTime(1000);
      });
      expect(live()).toHaveTextContent("1,984 characters left.");
    } finally {
      vi.useRealTimers();
    }
  });

  it("edits and pins a note", async () => {
    mocks.list.mockResolvedValue({ entries: [note], pinnedLength: 0 });
    mocks.updateNote.mockResolvedValue({ ...note, pinned: true });
    render(<MemorySection />, { wrapper });

    const item = await findNote("Likes green tea");
    await chooseAction("Likes green tea", "Edit note");
    const field = item.getByLabelText("Note");
    expect(field).toHaveFocus();
    fireEvent.change(field, { target: { value: "Likes black tea" } });
    fireEvent.click(
      item.getByRole("checkbox", {
        name: "Pin this note so the assistant always has it",
      }),
    );
    fireEvent.click(item.getByRole("button", { name: "Save note" }));

    expect(await item.findByText("Note saved.")).toBeVisible();
    expect(mocks.updateNote).toHaveBeenCalledWith({
      id: "1",
      content: "Likes black tea",
      pinned: true,
    });
  });

  it("checks the note before it saves", async () => {
    mocks.list.mockResolvedValue({ entries: [note], pinnedLength: 0 });
    render(<MemorySection />, { wrapper });

    const item = await findNote("Likes green tea");
    await chooseAction("Likes green tea", "Edit note");
    const field = item.getByLabelText("Note");
    fireEvent.change(field, { target: { value: "  " } });
    fireEvent.click(item.getByRole("button", { name: "Save note" }));
    expect(item.getByText("Enter the note.")).toBeVisible();
    expect(field).toHaveAttribute("aria-invalid", "true");

    fireEvent.change(field, { target: { value: "x".repeat(2001) } });
    expect(
      item.getByText("Over the limit by 1. Use at most 2,000 characters."),
    ).toBeVisible();
    fireEvent.click(item.getByRole("button", { name: "Save note" }));
    expect(
      item.getByText("Shorten the note to 2,000 characters or fewer."),
    ).toBeVisible();
    expect(mocks.updateNote).not.toHaveBeenCalled();
  });

  it("explains a full pinned budget and keeps the input", async () => {
    mocks.list.mockResolvedValue({ entries: [note], pinnedLength: 3990 });
    mocks.updateNote.mockRejectedValue(
      new ORPCError("PINNED_BUDGET_EXCEEDED", {
        status: 409,
        data: { used: 3990, limit: 4000, needed: 15 },
      }),
    );
    render(<MemorySection />, { wrapper });

    const item = await findNote("Likes green tea");
    await chooseAction("Likes green tea", "Edit note");
    fireEvent.click(
      item.getByRole("checkbox", {
        name: "Pin this note so the assistant always has it",
      }),
    );
    fireEvent.click(item.getByRole("button", { name: "Save note" }));

    expect(
      await item.findByText(/Pinned notes would use 4,005 of 4,000 characters/),
    ).toBeVisible();
    expect(item.getByLabelText("Note")).toHaveValue("Likes green tea");
  });

  it("deletes a note after confirmation", async () => {
    mocks.list.mockResolvedValueOnce({ entries: [note], pinnedLength: 0 });
    mocks.list.mockResolvedValue({ entries: [], pinnedLength: 0 });
    mocks.delete.mockResolvedValue(undefined);
    render(<MemorySection />, { wrapper });

    await findNote("Likes green tea");
    await chooseAction("Likes green tea", "Delete note");
    const dialog = await screen.findByRole("alertdialog");
    expect(within(dialog).getByText("Delete this note?")).toBeVisible();
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Delete note" }),
    );

    await waitFor(() => {
      expect(mocks.delete).toHaveBeenCalledWith({ id: "1" });
    });
    expect(
      await screen.findByText(/The assistant has no notes yet\./),
    ).toBeVisible();
    const status = screen.getByText("Note deleted.").parentElement;
    expect(status).toHaveAttribute("role", "status");
    expect(status).toHaveFocus();
  });

  it("clears the removal message when another note is edited", async () => {
    const other = { ...note, id: "2", content: "Uses blue ink" };
    mocks.list.mockResolvedValueOnce({
      entries: [note, other],
      pinnedLength: 0,
    });
    mocks.list.mockResolvedValue({ entries: [other], pinnedLength: 0 });
    mocks.delete.mockResolvedValue(undefined);
    render(<MemorySection />, { wrapper });

    await findNote("Likes green tea");
    await chooseAction("Likes green tea", "Delete note");
    const dialog = await screen.findByRole("alertdialog");
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Delete note" }),
    );
    expect(await screen.findByText("Note deleted.")).toBeVisible();

    await findNote("Uses blue ink");
    await chooseAction("Uses blue ink", "Edit note");
    expect(screen.queryByText("Note deleted.")).toBeNull();
  });

  it("explains that a note was deleted while it was edited", async () => {
    mocks.list.mockResolvedValueOnce({ entries: [note], pinnedLength: 0 });
    mocks.list.mockResolvedValue({ entries: [], pinnedLength: 0 });
    mocks.updateNote.mockRejectedValue(
      new ORPCError("MEMORY_NOT_FOUND", { status: 404 }),
    );
    render(<MemorySection />, { wrapper });

    const item = await findNote("Likes green tea");
    await chooseAction("Likes green tea", "Edit note");
    fireEvent.change(item.getByLabelText("Note"), {
      target: { value: "Likes black tea" },
    });
    fireEvent.click(item.getByRole("button", { name: "Save note" }));

    await screen.findByText("This note was deleted in the meantime.");
    expect(
      screen.getByText("This note was deleted in the meantime.").parentElement,
    ).toHaveFocus();
  });

  it("keeps an agent change that arrives while the editor is open", async () => {
    mocks.list.mockResolvedValue({ entries: [note], pinnedLength: 0 });
    mocks.updateNote.mockResolvedValue({ ...note, pinned: true });
    render(<MemorySection />, { wrapper });

    const item = await findNote("Likes green tea");
    await chooseAction("Likes green tea", "Edit note");
    mocks.list.mockResolvedValue({
      entries: [{ ...note, content: "Likes black tea" }],
      pinnedLength: 0,
    });
    await act(() => queryClient.invalidateQueries({ queryKey: ["memory"] }));
    fireEvent.click(
      item.getByRole("checkbox", {
        name: "Pin this note so the assistant always has it",
      }),
    );
    fireEvent.click(item.getByRole("button", { name: "Save note" }));

    await waitFor(() => {
      expect(mocks.updateNote).toHaveBeenCalledWith({ id: "1", pinned: true });
    });
  });

  it("sends only the fields that changed", async () => {
    mocks.list.mockResolvedValue({ entries: [note], pinnedLength: 0 });
    mocks.updateNote.mockResolvedValue({ ...note, pinned: true });
    render(<MemorySection />, { wrapper });

    const item = await findNote("Likes green tea");
    await chooseAction("Likes green tea", "Edit note");
    fireEvent.click(item.getByRole("button", { name: "Save note" }));
    expect(
      screen.getByRole("button", { name: "Actions for Likes green tea" }),
    ).toHaveFocus();
    expect(mocks.updateNote).not.toHaveBeenCalled();

    await chooseAction("Likes green tea", "Edit note");
    fireEvent.click(
      item.getByRole("checkbox", {
        name: "Pin this note so the assistant always has it",
      }),
    );
    fireEvent.click(item.getByRole("button", { name: "Save note" }));
    await waitFor(() => {
      expect(mocks.updateNote).toHaveBeenCalledWith({ id: "1", pinned: true });
    });
  });
});
