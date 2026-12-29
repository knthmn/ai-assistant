import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { ComponentTestingProvider } from "@/components/testUtils";

import { BrowserPanel } from "./BrowserPanel";

const mocks = vi.hoisted(() => ({ status: vi.fn(), close: vi.fn() }));

vi.mock("./browserPanelState", () => ({ useCloseBrowser: () => mocks.close }));

vi.mock("@/lib/orpc", () => ({
  client: { browser: { status: mocks.status } },
}));

function renderPage() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  const view = render(<BrowserPanel backLabel="Main chat" />, {
    wrapper: ({ children }: { children: ReactNode }) => (
      <ComponentTestingProvider>
        <QueryClientProvider client={queryClient}>
          {children}
        </QueryClientProvider>
      </ComponentTestingProvider>
    ),
  });
  return { ...view, queryClient };
}

describe("BrowserPanel", () => {
  beforeEach(() => {
    mocks.status.mockReset();
  });

  it("says the browser is not running and offers no viewer", async () => {
    mocks.status.mockResolvedValue({ running: false });
    renderPage();

    expect(
      await screen.findByText(/The browser is not running\./),
    ).toHaveAttribute("role", "status");
    expect(
      screen.queryByRole("button", { name: "Show the browser" }),
    ).not.toBeInTheDocument();
    expect(document.querySelector("iframe")).toBeNull();
  });

  it("closes from the back button", () => {
    mocks.status.mockResolvedValue({ running: false });
    renderPage();

    fireEvent.click(screen.getByRole("button", { name: "Main chat" }));

    expect(mocks.close).toHaveBeenCalledOnce();
  });

  it("shows the viewer only after the user asks for it", async () => {
    mocks.status.mockResolvedValue({ running: true });
    renderPage();

    fireEvent.click(
      await screen.findByRole("button", { name: "Show the browser" }),
    );

    const frame = screen.getByTitle("The assistant’s browser");
    expect(frame).toHaveAttribute("sandbox", "allow-scripts allow-same-origin");
    const url = new URL(frame.getAttribute("src") ?? "", "https://test.local");
    expect(url.pathname).toBe("/api/browser/viewer/index.html");
    expect(url.searchParams.get("path")).toBe("api/browser/viewer/websockify");
    expect(url.searchParams.get("show_control_bar")).toBe("1");
    expect(url.searchParams.get("clipboard_seamless")).toBe("0");
    expect(url.searchParams.get("resize")).toBe("scale");
    expect(screen.getByRole("status")).toHaveTextContent(
      "The browser is running.",
    );
  });

  it("offers to reconnect after the viewer closes for inactivity", async () => {
    mocks.status.mockResolvedValue({ running: true });
    renderPage();
    fireEvent.click(
      await screen.findByRole("button", { name: "Show the browser" }),
    );
    const frame = screen.getByTitle<HTMLIFrameElement>(
      "The assistant’s browser",
    );

    act(() => {
      window.dispatchEvent(
        new MessageEvent("message", {
          data: { action: "idle_session_timeout" },
          origin: "https://evil.example",
          source: frame.contentWindow,
        }),
      );
    });
    expect(screen.getByTitle("The assistant’s browser")).toBe(frame);

    act(() => {
      window.dispatchEvent(
        new MessageEvent("message", {
          data: { action: "idle_session_timeout" },
          origin: window.location.origin,
          source: frame.contentWindow,
        }),
      );
    });
    expect(screen.queryByTitle("The assistant’s browser")).toBeNull();
    expect(screen.getByRole("status")).toHaveTextContent(
      "The browser view closed after a time without use.",
    );

    expect(screen.getByRole("heading", { name: "Browser" })).toHaveFocus();

    fireEvent.click(screen.getByRole("button", { name: "Reconnect" }));
    expect(screen.getByTitle("The assistant’s browser")).not.toBe(frame);
  });

  it("removes the viewer and returns focus when the browser stops", async () => {
    mocks.status.mockResolvedValue({ running: true });
    const { queryClient } = renderPage();
    fireEvent.click(
      await screen.findByRole("button", { name: "Show the browser" }),
    );
    expect(screen.getByTitle("The assistant’s browser")).toBeInTheDocument();

    mocks.status.mockResolvedValue({ running: false });
    await act(async () => {
      await queryClient.refetchQueries();
    });

    expect(
      await screen.findByText(/The browser is not running\./),
    ).toBeInTheDocument();
    expect(screen.queryByTitle("The assistant’s browser")).toBeNull();
    expect(screen.getByRole("heading", { name: "Browser" })).toHaveFocus();
  });

  it("moves focus out of the viewer on its keyboard shortcut", async () => {
    mocks.status.mockResolvedValue({ running: true });
    renderPage();
    fireEvent.click(
      await screen.findByRole("button", { name: "Show the browser" }),
    );
    const frame = screen.getByTitle<HTMLIFrameElement>(
      "The assistant’s browser",
    );
    frame.focus();

    act(() => {
      window.dispatchEvent(
        new MessageEvent("message", {
          data: { action: "togglenav", value: null },
          origin: window.location.origin,
          source: frame.contentWindow,
        }),
      );
    });

    expect(screen.getByRole("heading", { name: "Browser" })).toHaveFocus();
    expect(screen.getByText(/press Ctrl\+Shift\+1/)).toBeInTheDocument();
  });
});
