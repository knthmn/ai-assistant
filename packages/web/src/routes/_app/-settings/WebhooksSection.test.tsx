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
  const row = (await screen.findByRole("button", { name })).closest("li");
  if (!row) throw new Error("Missing row");
  return within(row);
}

async function openWebhook(name: string) {
  const item = await findWebhook(name);
  fireEvent.click(item.getByRole("button", { name }));
  return within(await screen.findByRole("dialog", { name }));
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

  it("starts collapsed when no action is needed", async () => {
    mocks.list.mockResolvedValue([
      { ...webhook, lastRequestAt: new Date("2026-01-02T10:00:00Z") },
    ]);
    render(<WebhooksSection />, { wrapper });

    const item = await findWebhook("github-push");
    expect(item.getByText(/^Last request /)).toBeVisible();
    expect(item.getByText("Tell the user about pushes to main")).toBeVisible();
    expect(item.queryByRole("button", { name: "Copy address" })).toBeNull();
  });

  it("opens a missing signing secret directly", async () => {
    mocks.list.mockResolvedValue([
      { ...webhook, secretSource: "user", secretSet: false, secretSetAt: null },
    ]);
    render(<WebhooksSection />, { wrapper });

    const item = await findWebhook("github-push");
    expect(item.getByText("Needs a signing secret")).toBeVisible();
    fireEvent.click(
      item.getByRole("button", { name: "Enter secret for github-push" }),
    );
    expect(await screen.findByLabelText("Signing secret")).toBeVisible();
  });

  it("shows the webhook details", async () => {
    mocks.list.mockResolvedValue([webhook]);
    render(<WebhooksSection />, { wrapper });

    const item = await openWebhook("github-push");
    expect(item.getByText("No requests yet")).toBeVisible();
    expect(item.getByText("Tell the user about pushes to main")).toBeVisible();
    expect(item.getByText("https://test.local/api/webhooks/abc")).toBeVisible();
    expect(item.getByText(/1,234 requests/)).toBeVisible();
    expect(
      item.getByText("The assistant manages the signing secret."),
    ).toBeVisible();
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

    const item = await openWebhook("github-push");
    fireEvent.click(item.getByRole("button", { name: "Copy address" }));

    expect(await item.findByText("Address copied.")).toBeVisible();
    expect(writeText).toHaveBeenCalledWith(webhook.url);
  });

  it("deletes a webhook after confirmation", async () => {
    mocks.list.mockResolvedValueOnce([webhook]).mockResolvedValue([]);
    mocks.delete.mockResolvedValue(undefined);
    render(<WebhooksSection />, { wrapper });

    const item = await findWebhook("github-push");
    fireEvent.click(
      item.getByRole("button", { name: "Actions for github-push" }),
    );
    fireEvent.click(
      await screen.findByRole("menuitem", { name: "Delete webhook" }),
    );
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
      expect(screen.queryByRole("button", { name: "github-push" })).toBeNull();
    });
  });

  it("keeps the dialog open after saving removes its row from the filtered list", async () => {
    const needed: WebhookDto = {
      ...webhook,
      secretSource: "user",
      secretSet: false,
      secretSetAt: null,
    };
    mocks.list.mockResolvedValue([
      needed,
      ...Array.from({ length: 10 }, (_, i) => ({
        ...webhook,
        id: `other-${String(i)}`,
        name: `Other ${String(i)}`,
      })),
    ]);
    mocks.setSecret.mockResolvedValue({
      ...needed,
      secretSet: true,
      secretSetAt: new Date(),
    });
    render(<WebhooksSection />, { wrapper });
    fireEvent.click(
      await screen.findByRole("button", { name: "Missing secret 1" }),
    );
    const item = await openWebhook("github-push");
    fireEvent.change(item.getByLabelText("Signing secret"), {
      target: { value: "example-signature" },
    });
    fireEvent.click(item.getByRole("button", { name: "Save secret" }));
    expect(await item.findByText("Secret saved.")).toBeVisible();
    expect(item.getByRole("button", { name: "Replace secret" })).toHaveFocus();
    fireEvent.click(item.getByRole("button", { name: "Replace secret" }));
    fireEvent.click(item.getByRole("button", { name: "Cancel" }));
    fireEvent.click(item.getByText("Close"));
    await waitFor(() => {
      expect(screen.getByRole("heading", { name: "Webhooks" })).toHaveFocus();
    });
    expect(screen.queryByRole("button", { name: "github-push" })).toBeNull();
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

    const item = await openWebhook("github-push");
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
    expect(item.getByText(/^Signing secret set on /)).toBeVisible();
    const menu = item.getByRole("button", { name: "Replace secret" });
    expect(menu).toHaveFocus();
    expect(document.body.innerHTML).not.toContain("whsec_from_provider");

    fireEvent.click(menu);

    const replacement = item.getByLabelText("New signing secret");
    expect(replacement).toHaveAttribute("placeholder", "••••••••");
    await waitFor(() => {
      expect(replacement).toHaveFocus();
    });
    fireEvent.click(item.getByRole("button", { name: "Cancel" }));
    expect(item.getByRole("button", { name: "Replace secret" })).toHaveFocus();

    mocks.deleteSecret.mockResolvedValue({
      ...needed,
      secretSet: false,
      secretSetAt: null,
    });
    fireEvent.click(
      await screen.findByRole("button", { name: "Delete secret" }),
    );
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

    const item = await openWebhook("github-push");
    fireEvent.change(item.getByLabelText("Signing secret"), {
      target: { value: "long-enough" },
    });
    fireEvent.click(item.getByRole("button", { name: "Save secret" }));

    expect(
      await item.findByText("Enter a secret of at most 1024 characters."),
    ).toBeVisible();
  });
});
