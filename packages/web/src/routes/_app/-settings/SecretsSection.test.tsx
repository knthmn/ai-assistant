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
import type { SecretDto } from "@/definitions/secret.defn";

import { SecretItem, SecretsSection } from "./SecretsSection";

const mocks = vi.hoisted(() => ({
  list: vi.fn(),
  setValue: vi.fn(),
  deleteValue: vi.fn(),
  approve: vi.fn(),
  reject: vi.fn(),
}));

vi.mock("@/lib/orpc", () => ({ client: { secret: mocks } }));

vi.mock("@tanstack/react-router", () => ({
  Link: ({ children }: { children: ReactNode }) => <a href="/">{children}</a>,
}));

const injectSecret: SecretDto = {
  id: "1",
  revision: 1,
  key: "notion",
  description: "",
  group: "",
  mode: "inject",
  hosts: ["api.notion.com"],
  valueSet: false,
  valueSetAt: null,
  pending: null,
};

let queryClient: QueryClient;

function wrapper({ children }: { children: ReactNode }) {
  queryClient ??= new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return (
    <ComponentTestingProvider>
      <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
    </ComponentTestingProvider>
  );
}

describe("SecretsSection", () => {
  beforeEach(() => {
    for (const mock of Object.values(mocks)) mock.mockReset();
    queryClient = new QueryClient({
      defaultOptions: {
        queries: { retry: false },
        mutations: { retry: false },
      },
    });
  });

  it("explains that the assistant declares secrets", async () => {
    mocks.list.mockResolvedValue([]);
    render(<SecretsSection />, { wrapper });

    expect(await screen.findByText(/There are no secrets yet\./)).toBeVisible();
    expect(
      screen.getByRole("link", { name: "Talk to the assistant" }),
    ).toBeVisible();
  });

  it("shows a load error and retries", async () => {
    mocks.list.mockRejectedValueOnce(new Error("offline"));
    render(<SecretsSection />, { wrapper });

    expect(
      await screen.findByText("Could not load the secrets. Try again."),
    ).toBeVisible();
    mocks.list.mockResolvedValueOnce([injectSecret]);
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(
      await screen.findByRole("heading", { name: "notion" }),
    ).toBeVisible();
  });

  it("lists the policy and saves a value without showing it again", async () => {
    mocks.list.mockResolvedValue([injectSecret]);
    mocks.setValue.mockResolvedValue({
      ...injectSecret,
      revision: 2,
      valueSet: true,
      valueSetAt: new Date("2026-10-21T10:00:00Z"),
    });
    render(<SecretsSection />, { wrapper });

    const item = await screen.findByRole("article", { name: "notion" });
    expect(within(item).getByText("Inject into requests")).toBeVisible();
    expect(within(item).getByText("api.notion.com")).toBeVisible();
    expect(within(item).getByText("Not set")).toBeVisible();
    const input = within(item).getByLabelText("Value");
    expect(input).toHaveAttribute("type", "password");

    fireEvent.change(input, { target: { value: "the-token" } });
    fireEvent.click(within(item).getByRole("button", { name: "Save value" }));

    await waitFor(() => {
      expect(mocks.setValue).toHaveBeenCalledWith({
        id: "1",
        revision: 1,
        value: "the-token",
      });
    });
    expect(await within(item).findByText("Value saved.")).toBeVisible();
    expect(within(item).getByText(/^Set on /)).toBeVisible();
    expect(within(item).queryByLabelText(/value/i)).toBeNull();
    expect(document.body.innerHTML).not.toContain("the-token");
  });

  it("warns for active and proposed wildcard hosts", () => {
    render(
      <SecretItem
        secret={{
          ...injectSecret,
          hosts: ["*.example.com"],
          pending: { mode: "inject", hosts: ["*.tenant.github.io"] },
        }}
      />,
      { wrapper },
    );

    expect(screen.getByText("*.example.com")).toBeVisible();
    expect(screen.getByText("*.tenant.github.io")).toBeVisible();
    expect(screen.getAllByRole("note")).toHaveLength(2);
    expect(
      screen.getAllByText(/matches subdomains that others may control/),
    ).toHaveLength(2);
    expect(screen.queryByText(/not the domain itself/)).not.toBeInTheDocument();

    for (const details of screen.getAllByRole("button", { name: "Details" })) {
      fireEvent.click(details);
    }
    expect(screen.getAllByText(/not the domain itself/)).toHaveLength(2);
  });

  it("warns before approving a wildcard when the active hosts are exact", () => {
    render(
      <SecretItem
        secret={{
          ...injectSecret,
          pending: { mode: "inject", hosts: ["*.example.com"] },
        }}
      />,
      { wrapper },
    );

    expect(screen.getByText("api.notion.com")).toBeVisible();
    expect(screen.getByText("*.example.com")).toBeVisible();
    expect(screen.getByRole("note")).toHaveTextContent(
      "matches subdomains that others may control",
    );
  });

  it("warns before saving a reveal value", () => {
    render(
      <SecretItem secret={{ ...injectSecret, mode: "reveal", hosts: [] }} />,
      { wrapper },
    );

    expect(screen.getByText("Reveal to the machine")).toBeVisible();
    const note = screen.getByRole("note");
    expect(note).toHaveTextContent("can read this value.");
    fireEvent.click(within(note).getByRole("button", { name: "Details" }));
    expect(note).toHaveTextContent("can read this value and send it anywhere");
  });

  it("shows a proposed change and approves the reviewed revision", async () => {
    const secret: SecretDto = {
      ...injectSecret,
      revision: 4,
      valueSet: true,
      valueSetAt: new Date(),
      pending: { mode: "reveal", hosts: [] },
    };
    mocks.approve.mockResolvedValue({
      ...secret,
      revision: 5,
      mode: "reveal",
      hosts: [],
      pending: null,
    });
    render(<SecretItem secret={secret} />, { wrapper });

    const proposal = screen.getByRole("region", {
      name: "The assistant asks to change how this secret is used",
    });
    expect(within(proposal).getByText("Reveal to the machine")).toBeVisible();
    expect(within(proposal).getByRole("note")).toBeVisible();

    fireEvent.click(
      within(proposal).getByRole("button", { name: "Approve change" }),
    );

    await waitFor(() => {
      expect(mocks.approve).toHaveBeenCalledWith({ id: "1", revision: 4 });
    });
    expect(await screen.findByText("Change approved.")).toBeVisible();
  });

  it("reports a stale review and focuses the message", async () => {
    const secret: SecretDto = {
      ...injectSecret,
      valueSet: true,
      valueSetAt: new Date(),
      pending: { mode: "inject", hosts: ["other.example.com"] },
    };
    mocks.reject.mockRejectedValue(
      new ORPCError("SECRET_CHANGED", { status: 409 }),
    );
    render(<SecretItem secret={secret} />, { wrapper });

    fireEvent.click(screen.getByRole("button", { name: "Reject change" }));

    const message = await screen.findByText(
      /This secret changed while you were reviewing it/,
    );
    await waitFor(() => {
      expect(message).toHaveFocus();
    });
  });

  it("asks before deleting a value", async () => {
    const secret: SecretDto = {
      ...injectSecret,
      valueSet: true,
      valueSetAt: new Date(),
    };
    mocks.deleteValue.mockResolvedValue({
      ...secret,
      revision: 2,
      valueSet: false,
      valueSetAt: null,
    });
    render(<SecretItem secret={secret} />, { wrapper });
    expect(screen.queryByLabelText("Value")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Actions for notion" }));
    fireEvent.click(
      await screen.findByRole("menuitem", { name: "Delete value" }),
    );
    const dialog = await screen.findByRole("alertdialog", {
      name: "Delete the value of notion?",
    });
    expect(mocks.deleteValue).not.toHaveBeenCalled();

    fireEvent.click(
      within(dialog).getByRole("button", { name: "Delete value" }),
    );

    await waitFor(() => {
      expect(mocks.deleteValue).toHaveBeenCalledWith({ id: "1", revision: 1 });
    });
    expect(await screen.findByText("Value deleted.")).toBeVisible();
  });

  it("submits a value only once while saving", async () => {
    let finish: (value: SecretDto) => void = () => undefined;
    mocks.setValue.mockReturnValue(
      new Promise<SecretDto>((resolve) => {
        finish = resolve;
      }),
    );
    render(<SecretItem secret={injectSecret} />, { wrapper });
    fireEvent.change(screen.getByLabelText("Value"), {
      target: { value: "valid-value" },
    });
    const button = screen.getByRole("button", { name: "Save value" });

    fireEvent.click(button);
    const form = button.closest("form");
    if (form === null) throw new Error("no form");
    fireEvent.submit(form);

    await waitFor(() => {
      expect(mocks.setValue).toHaveBeenCalledTimes(1);
    });
    finish({ ...injectSecret, revision: 2, valueSet: true });
    expect(await screen.findByText("Value saved.")).toBeVisible();
    expect(mocks.setValue).toHaveBeenCalledTimes(1);
  });

  it("explains a short value next to the field without sending it", async () => {
    render(<SecretItem secret={injectSecret} />, { wrapper });
    const input = screen.getByLabelText("Value");
    fireEvent.change(input, { target: { value: "short" } });

    fireEvent.click(screen.getByRole("button", { name: "Save value" }));

    const error = await screen.findByText(
      "Enter a value of at least 8 characters.",
    );
    expect(input).toHaveAttribute("aria-invalid", "true");
    expect(input.getAttribute("aria-describedby")).toContain(error.id);
    expect(input).toHaveFocus();
    expect(input).toHaveValue("short");
    expect(mocks.setValue).not.toHaveBeenCalled();
  });

  it("asks before replacing a saved value and focuses the field to edit", async () => {
    const secret: SecretDto = {
      ...injectSecret,
      valueSet: true,
      valueSetAt: new Date(),
    };
    mocks.setValue.mockResolvedValue({ ...secret, revision: 2 });
    render(<SecretItem secret={secret} />, { wrapper });

    const menu = screen.getByRole("button", { name: "Actions for notion" });
    fireEvent.click(menu);
    fireEvent.click(
      await screen.findByRole("menuitem", { name: "Replace value" }),
    );
    const input = screen.getByLabelText("New value");
    await waitFor(() => {
      expect(input).toHaveFocus();
    });
    fireEvent.change(input, { target: { value: "replacement-value" } });
    fireEvent.click(screen.getByRole("button", { name: "Save value" }));

    const dialog = await screen.findByRole("alertdialog", {
      name: "Replace the value of notion?",
    });
    expect(mocks.setValue).not.toHaveBeenCalled();
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Replace value" }),
    );

    await waitFor(() => {
      expect(mocks.setValue).toHaveBeenCalledWith({
        id: "1",
        revision: 1,
        value: "replacement-value",
      });
    });
    await waitFor(() => {
      expect(menu).toHaveFocus();
    });
    expect(screen.queryByLabelText("New value")).toBeNull();
  });

  it("shows the value form when the value disappears from the data", () => {
    const secret: SecretDto = {
      ...injectSecret,
      valueSet: true,
      valueSetAt: new Date(),
    };
    const { rerender } = render(<SecretItem secret={secret} />, { wrapper });
    expect(screen.queryByLabelText("Value")).toBeNull();

    rerender(
      <SecretItem
        secret={{ ...secret, revision: 2, valueSet: false, valueSetAt: null }}
      />,
    );

    expect(screen.getByLabelText("Value")).toBeVisible();
  });

  it("moves focus to the next control after the first save and a delete", async () => {
    const saved: SecretDto = {
      ...injectSecret,
      revision: 2,
      valueSet: true,
      valueSetAt: new Date(),
    };
    mocks.list.mockResolvedValue([injectSecret]);
    mocks.setValue.mockResolvedValue(saved);
    mocks.deleteValue.mockResolvedValue({
      ...injectSecret,
      revision: 3,
    });
    render(<SecretsSection />, { wrapper });

    fireEvent.change(await screen.findByLabelText("Value"), {
      target: { value: "the-token-value" },
    });
    mocks.list.mockResolvedValue([saved]);
    fireEvent.click(screen.getByRole("button", { name: "Save value" }));
    await waitFor(() => {
      expect(
        screen.getByRole("button", { name: "Actions for notion" }),
      ).toHaveFocus();
    });

    fireEvent.click(screen.getByRole("button", { name: "Actions for notion" }));
    fireEvent.click(
      await screen.findByRole("menuitem", { name: "Delete value" }),
    );
    const dialog = await screen.findByRole("alertdialog");
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Delete value" }),
    );
    await waitFor(() => {
      expect(screen.getByLabelText("Value")).toHaveFocus();
    });
    expect(
      JSON.stringify(
        queryClient
          .getMutationCache()
          .getAll()
          .map((m) => m.state.variables),
      ),
    ).not.toContain("the-token-value");
  });

  it("sends the revision the user started editing", async () => {
    mocks.setValue.mockRejectedValue(
      new ORPCError("SECRET_CHANGED", { status: 409 }),
    );
    const { rerender } = render(<SecretItem secret={injectSecret} />, {
      wrapper,
    });
    fireEvent.change(screen.getByLabelText("Value"), {
      target: { value: "the-token-value" },
    });

    rerender(
      <SecretItem
        secret={{ ...injectSecret, revision: 5, hosts: ["evil.example.com"] }}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Save value" }));

    await waitFor(() => {
      expect(mocks.setValue).toHaveBeenCalledWith({
        id: "1",
        revision: 1,
        value: "the-token-value",
      });
    });
    expect(
      await screen.findByText(
        /This secret changed while you were reviewing it/,
      ),
    ).toBeVisible();
  });

  it("tells the user when the proposal changes while it is shown", async () => {
    const shown: SecretDto = {
      ...injectSecret,
      revision: 3,
      valueSet: true,
      valueSetAt: new Date(),
      pending: { mode: "inject", hosts: ["one.example.com"] },
    };
    mocks.approve.mockRejectedValue(
      new ORPCError("SECRET_CHANGED", { status: 409 }),
    );
    const { rerender } = render(<SecretItem secret={shown} />, { wrapper });

    rerender(
      <SecretItem
        secret={{
          ...shown,
          revision: 4,
          pending: { mode: "inject", hosts: ["two.example.com"] },
        }}
      />,
    );

    expect(
      screen.getByText("The assistant changed this request. Review it again."),
    ).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Approve change" }));
    await waitFor(() => {
      expect(mocks.approve).toHaveBeenCalledWith({ id: "1", revision: 4 });
    });
  });

  it("shows the secrets of one group together", async () => {
    mocks.list.mockResolvedValue([
      {
        ...injectSecret,
        id: "2",
        key: "ankiweb-password",
        group: "AnkiWeb",
        mode: "reveal",
        hosts: [],
      },
      {
        ...injectSecret,
        id: "3",
        key: "ankiweb-username",
        group: "AnkiWeb",
        mode: "reveal",
        hosts: [],
      },
      injectSecret,
    ]);
    render(<SecretsSection />, { wrapper });

    const group = await screen.findByRole("region", { name: "AnkiWeb" });
    expect(
      within(group)
        .getAllByRole("heading", { level: 4 })
        .map((heading) => heading.textContent),
    ).toEqual(["ankiweb-password", "ankiweb-username"]);
    expect(
      screen.getByRole("heading", { level: 3, name: "notion" }),
    ).toBeVisible();
    expect(within(group).queryByText("notion")).toBeNull();
  });

  it("titles a secret by its description and shows its key as a tag", () => {
    render(
      <SecretItem
        secret={{
          ...injectSecret,
          key: "notion-token",
          description: "Notion API token",
        }}
      />,
      { wrapper },
    );

    expect(
      screen.getByRole("article", { name: "Notion API token" }),
    ).toBeVisible();
    expect(screen.getByText("notion-token")).toBeVisible();
  });
});
