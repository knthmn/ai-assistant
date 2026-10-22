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
import type { WebhookDto } from "@/definitions/webhook.defn";

import { WebhooksSection } from "./WebhooksSection";

const mocks = vi.hoisted(() => ({
  list: vi.fn(),
  delete: vi.fn(),
  setSecret: vi.fn(),
  deleteSecret: vi.fn(),
}));

vi.mock("@/lib/orpc", () => ({ client: { webhook: mocks } }));

vi.mock("@tanstack/react-router", () => ({
  Link: ({ children }: { children: ReactNode }) => <a href="/">{children}</a>,
}));

const webhook: WebhookDto = {
  id: "w1",
  name: "github-push",
  purpose: "Tell the user about pushes to main",
  url: "https://test.local/api/webhooks/abc",
  secretSource: "agent",
  secretSet: true,
  secretSetAt: new Date("2026-01-01T10:00:00Z"),
  requestCount: 1234,
  lastRequestAt: null,
  createdAt: new Date("2026-01-01T10:00:00Z"),
};

let queryClient: QueryClient;

function wrapper({ children }: { children: ReactNode }) {
  return (
    <ComponentTestingProvider>
      <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
    </ComponentTestingProvider>
  );
}

async function findWebhook(name: string) {
  return within(await screen.findByRole("article", { name }));
}

describe("WebhooksSection", () => {
  beforeEach(() => {
    for (const mock of Object.values(mocks)) mock.mockReset();
    queryClient = new QueryClient({
      defaultOptions: {
        queries: { retry: false },
        mutations: { retry: false },
      },
    });
  });

  it("explains an empty list", async () => {
    mocks.list.mockResolvedValue([]);
    render(<WebhooksSection />, { wrapper });

    expect(
      await screen.findByText(/There are no webhooks yet\./),
    ).toBeVisible();
  });

  it("moves focus to the heading after a successful retry", async () => {
    mocks.list
      .mockRejectedValueOnce(new Error("offline"))
      .mockResolvedValue([webhook]);
    render(<WebhooksSection />, { wrapper });

    const retry = await screen.findByRole("button", { name: "Try again" });
    retry.focus();
    fireEvent.click(retry);

    await findWebhook("github-push");
    expect(screen.getByRole("heading", { name: "Webhooks" })).toHaveFocus();
  });

  it("shows the webhook details", async () => {
    mocks.list.mockResolvedValue([webhook]);
    render(<WebhooksSection />, { wrapper });

    const item = await findWebhook("github-push");
    expect(item.getByText("Tell the user about pushes to main")).toBeVisible();
    expect(item.getByText("https://test.local/api/webhooks/abc")).toBeVisible();
    expect(item.getByText("Never")).toBeVisible();
    expect(item.getByText("1,234")).toBeVisible();
    expect(item.getByText("Managed by the assistant")).toBeVisible();
    expect(item.queryByLabelText("Signing secret")).toBeNull();
  });

  it("copies the address", async () => {
    const writeText = vi.fn(() => Promise.resolve());
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText },
      configurable: true,
    });
    mocks.list.mockResolvedValue([webhook]);
    render(<WebhooksSection />, { wrapper });

    const item = await findWebhook("github-push");
    fireEvent.click(item.getByRole("button", { name: "Copy address" }));

    expect(await item.findByText("Address copied.")).toBeVisible();
    expect(writeText).toHaveBeenCalledWith(webhook.url);
  });

  it("deletes a webhook after confirmation", async () => {
    mocks.list.mockResolvedValueOnce([webhook]).mockResolvedValue([]);
    mocks.delete.mockResolvedValue(undefined);
    render(<WebhooksSection />, { wrapper });

    const item = await findWebhook("github-push");
    fireEvent.click(item.getByRole("button", { name: "Delete webhook" }));
    const dialog = await screen.findByRole("alertdialog");
    expect(
      within(dialog).getByText("Delete the webhook github-push?"),
    ).toBeVisible();
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Delete webhook" }),
    );

    expect(await screen.findByText("Webhook deleted.")).toBeVisible();
    expect(mocks.delete).toHaveBeenCalledWith({ id: "w1" });
    await waitFor(() => {
      expect(screen.queryByRole("article")).toBeNull();
    });
  });

  it("asks for a user secret, saves it and never shows it", async () => {
    const needed: WebhookDto = {
      ...webhook,
      secretSource: "user",
      secretSet: false,
      secretSetAt: null,
    };
    mocks.list.mockResolvedValue([needed]);
    mocks.setSecret.mockResolvedValue({
      ...needed,
      secretSet: true,
      secretSetAt: new Date(),
    });
    render(<WebhooksSection />, { wrapper });

    const item = await findWebhook("github-push");
    expect(item.getByText("Needed: enter it below")).toBeVisible();
    const input = item.getByLabelText("Signing secret");
    fireEvent.change(input, { target: { value: "short" } });
    fireEvent.click(item.getByRole("button", { name: "Save secret" }));
    expect(
      await item.findByText("Enter a secret of at least 8 characters."),
    ).toBeVisible();
    expect(mocks.setSecret).not.toHaveBeenCalled();

    fireEvent.change(input, { target: { value: "whsec_from_provider" } });
    fireEvent.click(item.getByRole("button", { name: "Save secret" }));

    expect(await item.findByText("Secret saved.")).toBeVisible();
    expect(mocks.setSecret).toHaveBeenCalledWith({
      id: "w1",
      value: "whsec_from_provider",
    });
    expect(item.queryByLabelText("Signing secret")).toBeNull();
    const replace = item.getByRole("button", { name: "Replace secret" });
    expect(replace).toBeVisible();
    expect(replace).toHaveFocus();
    expect(document.body.innerHTML).not.toContain("whsec_from_provider");

    mocks.deleteSecret.mockResolvedValue({
      ...needed,
      secretSet: false,
      secretSetAt: null,
    });
    fireEvent.click(item.getByRole("button", { name: "Delete secret" }));
    const dialog = await screen.findByRole("alertdialog");
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Delete secret" }),
    );

    expect(await item.findByText("Secret deleted.")).toBeVisible();
    expect(item.getByLabelText("Signing secret")).toHaveFocus();
  });

  it("shows a server-side secret problem", async () => {
    mocks.list.mockResolvedValue([
      { ...webhook, secretSource: "user", secretSet: false, secretSetAt: null },
    ]);
    mocks.setSecret.mockRejectedValue(
      new ORPCError("INVALID_WEBHOOK_SECRET", { data: { problem: "long" } }),
    );
    render(<WebhooksSection />, { wrapper });

    const item = await findWebhook("github-push");
    fireEvent.change(item.getByLabelText("Signing secret"), {
      target: { value: "long-enough" },
    });
    fireEvent.click(item.getByRole("button", { name: "Save secret" }));

    expect(
      await item.findByText("Enter a secret of at most 1024 characters."),
    ).toBeVisible();
  });
});
