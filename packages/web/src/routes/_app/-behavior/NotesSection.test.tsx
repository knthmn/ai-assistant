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

import { notePreview } from "./notePreview";
import { NotesSection } from "./NotesSection";

const mocks = vi.hoisted(() => ({
  list: vi.fn(),
  updateNote: vi.fn(),
  delete: vi.fn(),
}));

vi.mock("../-chat/useMediaQuery", () => ({ useMediaQuery: () => false }));

vi.mock("@/lib/orpc", () => ({ client: { memory: mocks } }));

vi.mock("@tanstack/react-router", () => ({
  useBlocker: () => ({ status: "idle" }),
}));

const note: MemoryEntryDto = {
  id: "1",
  content: "Likes green tea",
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

async function edit() {
  fireEvent.click(
    await screen.findByRole("button", { name: /Likes green tea/ }),
  );
  return screen.findByLabelText("Note");
}
function click(name: string) {
  fireEvent.click(screen.getByRole("button", { name }));
}

describe("NotesSection", () => {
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
    mocks.list.mockResolvedValue({ entries: [] });
    render(<NotesSection />, { wrapper });
    expect(await screen.findByText(/No notes yet/)).toBeVisible();
  });
  it("retries a load failure", async () => {
    mocks.list.mockRejectedValueOnce(new Error());
    render(<NotesSection />, { wrapper });
    await screen.findByText("Could not load the notes.");
    mocks.list.mockResolvedValue({ entries: [note] });
    click("Try again");
    expect(await screen.findByText(/^Updated /)).toBeVisible();
  });
  it("searches across pages, showing the match or the distinguishing text", async () => {
    const prefix = "W".repeat(1000);
    const entries = Array.from({ length: 11 }, (_, index) => ({
      ...note,
      id: String(index),
      content: `${prefix} choice ${String(index)}`,
    }));
    mocks.list.mockResolvedValue({ entries });
    render(<NotesSection />, { wrapper });
    const input = await screen.findByRole("searchbox");
    expect(screen.getAllByRole("listitem")).toHaveLength(10);
    expect(screen.getByText(/choice 9$/).textContent?.length).toBeLessThan(90);
    expect(screen.queryByText(/choice 10$/)).toBeNull();
    fireEvent.change(input, { target: { value: "Choice 10" } });
    expect(
      await screen.findByText("choice 10", { selector: "mark" }),
    ).toBeVisible();
    expect(screen.getAllByRole("listitem")).toHaveLength(1);
    fireEvent.change(input, { target: { value: "none" } });
    expect(await screen.findByText(/No notes match/)).toBeVisible();
    click("Clear search");
    expect(await screen.findByText("Page 1 of 2")).toBeVisible();
  });
  it("shows the difference alongside a long search without repeating overlapping excerpts", () => {
    const query = "Company customer support email";
    const shared = `${query} ${"same ".repeat(120)}weekly groceries is the `;
    const entry = { text: `${shared}red store.`, common: shared.length };
    const { snippet } = notePreview(entry, query, false);
    expect(snippet).toContain(query);
    expect(snippet.indexOf("red store")).toBeLessThan(65);
    expect(snippet).toContain("red store");
    expect(notePreview(entry, "groceries", false).snippet).toBe(
      "… groceries is the red store.",
    );
  });
  it("retains the draft on cancel and on delete failure", async () => {
    mocks.list.mockResolvedValue({ entries: [note] });
    mocks.delete.mockRejectedValue(new Error());
    render(<NotesSection />, { wrapper });
    fireEvent.change(await edit(), { target: { value: "Draft" } });
    click("Cancel");
    click("Keep editing");
    click("Delete note");
    click("Delete note");
    expect(await screen.findByText("Could not delete the note.")).toBeVisible();
    click("Cancel");
    expect(screen.getByLabelText("Note")).toHaveValue("Draft");
    click("Cancel");
    click("Discard");
    expect(await edit()).toHaveValue(note.content);
  });
  it("does not replace unsaved edits on refetch or check for newer text on save", async () => {
    mocks.list.mockResolvedValue({ entries: [note] });
    render(<NotesSection />, { wrapper });
    const field = await edit();
    fireEvent.change(field, { target: { value: "Draft" } });
    mocks.list.mockResolvedValue({ entries: [{ ...note, content: "Newer" }] });
    await act(() => queryClient.invalidateQueries({ queryKey: ["memory"] }));
    expect(field).toHaveValue("Draft");
    mocks.updateNote.mockResolvedValue({ ...note, content: "Draft" });
    click("Save");
    await waitFor(() => {
      expect(mocks.updateNote).toHaveBeenCalledWith({
        id: note.id,
        content: "Draft",
      });
    });
    expect(mocks.updateNote.mock.invocationCallOrder[0]).toBeLessThan(
      mocks.list.mock.invocationCallOrder[2] ?? 0,
    );
  });
  it("keeps a failed save and offers a retry", async () => {
    mocks.list.mockResolvedValue({ entries: [note] });
    mocks.updateNote.mockRejectedValueOnce(new Error());
    render(<NotesSection />, { wrapper });
    const field = await edit();
    fireEvent.change(field, { target: { value: "Draft" } });
    click("Save");
    await screen.findByText(/Could not save the note/);
    expect(field).toHaveValue("Draft");
    mocks.updateNote.mockResolvedValue({ ...note, content: "Draft" });
    click("Try again");
    await waitFor(() => {
      expect(screen.queryByRole("dialog")).toBeNull();
    });
    expect(mocks.updateNote).toHaveBeenCalledTimes(2);
  });
  it("keeps the draft available to copy if the note was deleted", async () => {
    mocks.list
      .mockResolvedValueOnce({ entries: [note] })
      .mockResolvedValue({ entries: [] });
    mocks.updateNote.mockRejectedValue(
      new ORPCError("MEMORY_NOT_FOUND", { status: 404 }),
    );
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText },
      configurable: true,
    });
    render(<NotesSection />, { wrapper });
    const field = await edit();
    fireEvent.change(field, { target: { value: "Draft" } });
    click("Save");
    await screen.findByText(/deleted while you edited/);
    expect(field).toHaveValue("Draft");
    click("Copy text");
    expect(writeText).toHaveBeenCalledWith("Draft");
    fireEvent.click(
      screen.getAllByRole("button", { name: "Close" }).at(-1) as HTMLElement,
    );
    click("Discard");
    expect(await screen.findByText(/No notes yet/)).toBeVisible();
  });
  it("shows a delayed count, rejects blank and long text", async () => {
    mocks.list.mockResolvedValue({ entries: [note] });
    render(<NotesSection />, { wrapper });
    const field = await edit();
    vi.useFakeTimers();
    try {
      const live = within(screen.getByRole("dialog"))
        .getByText("Note")
        .parentElement?.querySelector('[aria-live="polite"]');
      fireEvent.change(field, { target: { value: "   " } });
      expect(field).toHaveAttribute("aria-invalid", "true");
      expect(screen.getByText(/Enter some text/)).toBeVisible();
      fireEvent.change(field, { target: { value: "x".repeat(2001) } });
      expect(live).toHaveTextContent("");
      act(() => {
        vi.advanceTimersByTime(1000);
      });
      expect(live).toHaveTextContent("1 character too many");
      click("Save");
      expect(mocks.updateNote).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });
});
