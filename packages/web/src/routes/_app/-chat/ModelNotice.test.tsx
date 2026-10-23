import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  createMemoryHistory,
  createRootRoute,
  createRouter,
  RouterProvider,
} from "@tanstack/react-router";
import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { ComponentTestingProvider } from "@/components/testUtils";

import { ModelNotice } from "./ModelNotice";

const mocks = vi.hoisted(() => ({ status: vi.fn() }));

vi.mock("@/lib/orpc", () => ({ client: { models: mocks } }));

function renderNotice() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  const router = createRouter({
    routeTree: createRootRoute({ component: ModelNotice }),
    history: createMemoryHistory(),
  });
  return render(
    <ComponentTestingProvider>
      <QueryClientProvider client={queryClient}>
        <RouterProvider router={router} />
      </QueryClientProvider>
    </ComponentTestingProvider>,
  );
}

describe("ModelNotice", () => {
  beforeEach(() => {
    mocks.status.mockReset();
  });

  it("links to the settings when no usable model is set up", async () => {
    mocks.status.mockResolvedValue({ ready: false });
    renderNotice();

    expect(
      await screen.findByRole("link", { name: "Choose a model in Settings" }),
    ).toHaveAttribute("href", "/settings/general");
  });

  it("shows nothing when a model is ready", async () => {
    mocks.status.mockResolvedValue({ ready: true });
    renderNotice();

    await vi.waitFor(() => {
      expect(mocks.status).toHaveBeenCalled();
    });
    expect(screen.queryByRole("note")).not.toBeInTheDocument();
  });
});
