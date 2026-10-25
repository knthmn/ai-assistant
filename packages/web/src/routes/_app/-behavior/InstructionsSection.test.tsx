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

import { InstructionsSection } from "./InstructionsSection";

const mocks = vi.hoisted(() => ({
  get: vi.fn(),
  set: vi.fn(),
}));

type Location = { pathname: string };

const blocker = vi.hoisted(() => ({
  shouldBlock: undefined as
    | ((args: { next: { pathname: string } }) => boolean)
    | undefined,
  beforeUnload: undefined as (() => boolean) | undefined,
  state: { status: "idle" } as {
    status: "idle" | "blocked";
    proceed?: () => void;
    reset?: () => void;
  },
}));

vi.mock("@/lib/orpc", () => ({ client: { instructions: mocks } }));

vi.mock("@tanstack/react-router", () => ({
  useBlocker: (options: {
    shouldBlockFn: (args: { next: Location }) => boolean;
    enableBeforeUnload: () => boolean;
  }) => {
    blocker.shouldBlock = options.shouldBlockFn;
    blocker.beforeUnload = options.enableBeforeUnload;
    return blocker.state;
  },
}));

let queryClient: QueryClient;

function wrapper({ children }: { children: ReactNode }) {
  return (
    <ComponentTestingProvider>
      <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
    </ComponentTestingProvider>
  );
}

describe("InstructionsSection", () => {
  beforeEach(() => {
    for (const mock of Object.values(mocks)) mock.mockReset();
    blocker.state = { status: "idle" };
    blocker.shouldBlock = undefined;
    blocker.beforeUnload = undefined;
    queryClient = new QueryClient({
      defaultOptions: {
        queries: { retry: false },
        mutations: { retry: false },
      },
    });
  });

  it("shows the saved instructions and saves changes", async () => {
    mocks.get.mockResolvedValue({ text: "Reply in German." });
    mocks.set.mockResolvedValue({ text: "Reply in French." });
    render(<InstructionsSection />, { wrapper });

    const field = await screen.findByLabelText(
      "Instructions for the assistant",
    );
    expect(field).toHaveValue("Reply in German.");
    expect(screen.getByText("3,984 characters left.")).toBeVisible();

    fireEvent.change(field, { target: { value: "  Reply in French.  " } });
    fireEvent.click(screen.getByRole("button", { name: "Save instructions" }));

    expect(await screen.findByText("Instructions saved.")).toBeVisible();
    expect(mocks.set).toHaveBeenCalledWith({ text: "  Reply in French.  " });
    expect(field).toHaveValue("Reply in French.");
  });

  it("does not save instructions over the limit", async () => {
    mocks.get.mockResolvedValue({ text: "" });
    render(<InstructionsSection />, { wrapper });

    const field = await screen.findByLabelText(
      "Instructions for the assistant",
    );
    fireEvent.change(field, { target: { value: "x".repeat(4001) } });
    expect(
      screen.getByText("Over the limit by 1. Use at most 4,000 characters."),
    ).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Save instructions" }));

    expect(
      screen.getByText(
        "Shorten the instructions to 4,000 characters or fewer.",
      ),
    ).toBeVisible();
    expect(field).toHaveAttribute("aria-invalid", "true");
    expect(field).toHaveFocus();
    expect(mocks.set).not.toHaveBeenCalled();
  });

  it("keeps the text and moves the focus to the error when saving fails", async () => {
    mocks.get.mockResolvedValue({ text: "" });
    mocks.set.mockRejectedValue(new Error("offline"));
    render(<InstructionsSection />, { wrapper });

    const field = await screen.findByLabelText(
      "Instructions for the assistant",
    );
    fireEvent.change(field, { target: { value: "Be brief." } });
    fireEvent.click(screen.getByRole("button", { name: "Save instructions" }));

    const error = await screen.findByText(
      "Could not save the instructions. Try again.",
    );
    await waitFor(() => {
      expect(error).toHaveFocus();
    });
    expect(field).toHaveValue("Be brief.");
  });

  it("offers a retry when loading fails", async () => {
    mocks.get.mockRejectedValueOnce(new Error("offline"));
    render(<InstructionsSection />, { wrapper });

    expect(
      await screen.findByText("Could not load the instructions. Try again."),
    ).toBeVisible();
    mocks.get.mockResolvedValue({ text: "Be brief." });
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));

    expect(
      await screen.findByLabelText("Instructions for the assistant"),
    ).toHaveValue("Be brief.");
  });

  it("asks before leaving with unsaved changes", async () => {
    mocks.get.mockResolvedValue({ text: "Be brief." });
    mocks.set.mockResolvedValue({ text: "Be very brief." });
    const view = render(<InstructionsSection />, { wrapper });

    const field = await screen.findByLabelText(
      "Instructions for the assistant",
    );
    const notes = { next: { pathname: "/behavior/notes" } };
    expect(blocker.shouldBlock?.(notes)).toBe(false);
    expect(blocker.beforeUnload?.()).toBe(false);
    fireEvent.change(field, { target: { value: "Be very brief." } });
    expect(blocker.shouldBlock?.(notes)).toBe(true);
    expect(blocker.beforeUnload?.()).toBe(true);
    expect(
      blocker.shouldBlock?.({ next: { pathname: "/behavior/instructions" } }),
    ).toBe(false);
    expect(blocker.shouldBlock?.({ next: { pathname: "/behavior" } })).toBe(
      false,
    );

    const proceed = vi.fn();
    const reset = vi.fn();
    blocker.state = { status: "blocked", proceed, reset };
    view.rerender(<InstructionsSection />);
    const dialog = await screen.findByRole("alertdialog");
    expect(
      within(dialog).getByText("Leave without saving the instructions?"),
    ).toBeVisible();
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    await waitFor(() => {
      expect(reset).toHaveBeenCalled();
    });
    expect(proceed).not.toHaveBeenCalled();
    blocker.state = { status: "idle" };
    view.rerender(<InstructionsSection />);
    await waitFor(() => {
      expect(screen.queryByRole("alertdialog")).toBeNull();
    });

    fireEvent.click(screen.getByRole("button", { name: "Save instructions" }));
    await screen.findByText("Instructions saved.");
    expect(blocker.shouldBlock?.(notes)).toBe(false);
    expect(blocker.beforeUnload?.()).toBe(false);
  });

  it("leaves when the user confirms", async () => {
    mocks.get.mockResolvedValue({ text: "" });
    const view = render(<InstructionsSection />, { wrapper });
    fireEvent.change(
      await screen.findByLabelText("Instructions for the assistant"),
      { target: { value: "Be brief." } },
    );

    const proceed = vi.fn();
    const reset = vi.fn();
    blocker.state = { status: "blocked", proceed, reset };
    view.rerender(<InstructionsSection />);
    const dialog = await screen.findByRole("alertdialog");
    await act(async () => {
      fireEvent.click(
        within(dialog).getByRole("button", { name: "Leave without saving" }),
      );
      await Promise.resolve();
    });

    expect(proceed).toHaveBeenCalled();
    expect(reset).not.toHaveBeenCalled();
  });

  it("announces the character count after typing", async () => {
    mocks.get.mockResolvedValue({ text: "" });
    const { container } = render(<InstructionsSection />, { wrapper });
    const field = await screen.findByLabelText(
      "Instructions for the assistant",
    );
    vi.useFakeTimers();
    try {
      const live = () => container.querySelector('[aria-live="polite"]');
      fireEvent.change(field, { target: { value: "x".repeat(4001) } });
      expect(live()).toHaveTextContent("");
      act(() => {
        vi.advanceTimersByTime(1000);
      });
      expect(live()).toHaveTextContent(
        "Over the limit by 1. Use at most 4,000 characters.",
      );
    } finally {
      vi.useRealTimers();
    }
  });

  it("waits for fresh instructions instead of showing the cached ones", async () => {
    queryClient.setQueryData(["instructions"], { text: "Old." });
    const fresh = Promise.withResolvers<{ text: string }>();
    mocks.get.mockReturnValue(fresh.promise);
    render(<InstructionsSection />, { wrapper });

    expect(screen.getByText("Loading instructions…")).toBeVisible();
    expect(
      screen.queryByLabelText("Instructions for the assistant"),
    ).toBeNull();
    fresh.resolve({ text: "New." });

    expect(
      await screen.findByLabelText("Instructions for the assistant"),
    ).toHaveValue("New.");
  });
});
