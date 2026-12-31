import { ORPCError } from "@orpc/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { type ReactNode, useState } from "react";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { ComponentTestingProvider } from "@/components/testUtils";
import type { SecretDto } from "@/definitions/secret.defn";

import { ApprovalList, type Review } from "./ApprovalList";
import { SecretsSection } from "./SecretsSection";

const mocks = vi.hoisted(() => ({
  list: vi.fn(),
  setValue: vi.fn(),
  deleteValue: vi.fn(),
  approve: vi.fn(),
  reject: vi.fn(),
}));

vi.mock("@/lib/orpc", () => ({
  client: {
    secret: mocks,
    oauth: {
      list: () => Promise.resolve({ redirectUri: "", integrations: [] }),
    },
  },
}));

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

function Page() {
  const [review, setReview] = useState<Review | null>(null);
  return (
    <>
      <ApprovalList review={review} onReview={setReview} />
      <SecretsSection onReview={setReview} />
    </>
  );
}
const saved = { ...injectSecret, valueSet: true, valueSetAt: new Date() };
const proposal = {
  ...saved,
  source: null,
  delete: false,
  mode: "reveal" as const,
  hosts: [],
  key: "new-key",
  description: "New login",
};
async function open(secret = injectSecret) {
  fireEvent.click(
    await screen.findByRole("button", {
      name: secret.description || secret.key,
    }),
  );
  return within(await screen.findByRole("dialog"));
}
async function review() {
  fireEvent.click(
    await screen.findByRole("button", { name: /Review notion:/ }),
  );
  return within(await screen.findByRole("dialog"));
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
    render(<Page />, { wrapper });

    expect(await screen.findByText(/There are no secrets yet\./)).toBeVisible();
    expect(
      screen.getByRole("link", { name: "Talk to the assistant" }),
    ).toBeVisible();
  });

  it("shows a load error and retries", async () => {
    mocks.list.mockRejectedValueOnce(new Error("offline"));
    render(<Page />, { wrapper });

    expect(
      await screen.findByText("Could not load the secrets. Try again."),
    ).toBeVisible();
    mocks.list.mockResolvedValueOnce([injectSecret]);
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByRole("button", { name: "notion" })).toBeVisible();
  });

  it("shows the declaration, rejects short values and saves once without showing the value", async () => {
    mocks.list.mockResolvedValueOnce([injectSecret]).mockResolvedValue([saved]);
    mocks.setValue.mockResolvedValue({ ...saved, revision: 2 });
    render(<Page />, { wrapper });
    const dialog = await open();
    expect(dialog.getByText("api.notion.com")).toBeVisible();
    const input = dialog.getByLabelText("Value");
    const button = dialog.getByRole("button", { name: "Approve and save" });
    fireEvent.change(input, { target: { value: "short" } });
    fireEvent.click(button);
    expect(input).toHaveAccessibleDescription(/at least 8 characters/);
    expect(input).toHaveFocus();
    expect(mocks.setValue).not.toHaveBeenCalled();
    fireEvent.change(input, { target: { value: "example-value" } });
    fireEvent.click(button);
    fireEvent.click(button);
    expect(await screen.findByText("Value saved.")).toBeVisible();
    expect(document.body.innerHTML).not.toContain("example-value");
    expect(mocks.setValue).toHaveBeenCalledExactlyOnceWith({
      id: "1",
      revision: 1,
      value: "example-value",
    });
  });
  it("warns for wildcard hosts and shows the proposed and active declarations", async () => {
    mocks.list.mockResolvedValue([
      {
        ...saved,
        hosts: ["*.example.com"],
        pending: { ...proposal, mode: "inject", hosts: ["*.example.org"] },
      },
    ]);
    render(<Page />, { wrapper });
    const dialog = await review();
    expect(dialog.getByText("*.example.org")).toBeVisible();
    expect(dialog.getByText("*.example.com")).toBeVisible();
    expect(dialog.getByText(/wildcard also matches/)).toBeVisible();
  });
  it("shows the command warning first and approves one complete revision", async () => {
    mocks.list
      .mockResolvedValueOnce([{ ...saved, pending: proposal }])
      .mockResolvedValue([]);
    mocks.approve.mockResolvedValue({ ...saved, revision: 2 });
    render(<Page />, { wrapper });
    const dialog = await review();
    expect(dialog.getByText(/can read the value/)).toBeVisible();
    expect(dialog.getByText("new-key")).toBeVisible();
    expect(dialog.getByText("New login")).toBeVisible();
    fireEvent.click(dialog.getByRole("button", { name: "Approve all" }));
    expect(await screen.findByText("Change approved.")).toBeVisible();
    expect(mocks.approve).toHaveBeenCalledWith({ id: "1", revision: 1 });
  });
  it("requires opening a changed request and cannot approve a withdrawn request", async () => {
    const secret = { ...saved, pending: proposal };
    mocks.list.mockResolvedValue([secret]);
    render(<Page />, { wrapper });
    await review();
    queryClient.setQueryData(
      ["secrets"],
      [{ ...secret, revision: 2, pending: { ...proposal, delete: true } }],
    );
    fireEvent.click(
      await screen.findByRole("button", { name: "Show the new request" }),
    );
    expect(
      await screen.findByRole("button", { name: "Delete secret" }),
    ).toBeVisible();
    queryClient.setQueryData(["secrets"], [{ ...saved, revision: 3 }]);
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "no longer pending",
    );
    expect(screen.queryByRole("button", { name: "Delete secret" })).toBeNull();
    expect(mocks.approve).not.toHaveBeenCalled();
  });
  it("does not warn about widening when renaming and narrowing a wildcard", async () => {
    mocks.list.mockResolvedValue([
      {
        ...saved,
        hosts: ["*.example.com"],
        pending: {
          ...saved,
          delete: false,
          source: null,
          key: "new-key",
          hosts: ["api.example.com"],
        },
      },
    ]);
    render(<Page />, { wrapper });
    expect(
      await screen.findByRole("button", {
        name: "Review notion: Rename the key and 1 more change",
      }),
    ).toBeVisible();
    const dialog = await review();
    expect(dialog.queryByText(/can be sent to a new host/)).toBeNull();
    expect(dialog.getByText("api.example.com")).toBeVisible();
  });
  it("reviews letting commands read a value as a single change", async () => {
    mocks.list.mockResolvedValue([
      {
        ...saved,
        pending: {
          ...saved,
          mode: "reveal",
          hosts: [],
          source: null,
          delete: false,
        },
      },
    ]);
    render(<Page />, { wrapper });
    expect(
      await screen.findByRole("button", {
        name: "Review notion: Let commands read it",
      }),
    ).toBeVisible();
    const dialog = await review();
    expect(dialog.getByText("api.notion.com")).toBeVisible();
    expect(
      dialog.getByRole("button", { name: "Approve change" }),
    ).toBeVisible();
  });
  it("refreshes on a server-side revision conflict", async () => {
    mocks.list
      .mockResolvedValueOnce([{ ...saved, pending: proposal }])
      .mockResolvedValue([saved]);
    mocks.approve.mockRejectedValue(
      new ORPCError("SECRET_CHANGED", { status: 409 }),
    );
    render(<Page />, { wrapper });
    const dialog = await review();
    fireEvent.click(dialog.getByRole("button", { name: "Approve all" }));
    expect(await screen.findByText(/no longer pending/)).toBeVisible();
    expect(screen.queryByText("Change approved.")).toBeNull();
  });
  it("keeps a proposed first value out of Missing and allows manual entry instead", async () => {
    const secret = {
      ...injectSecret,
      pending: { ...injectSecret, delete: false, source: "generate" },
    };
    mocks.list.mockResolvedValue([
      secret,
      ...Array.from({ length: 10 }, (_, i) => ({
        ...injectSecret,
        id: `k${String(i)}`,
        hosts: ["example.org"],
        key: `k${String(i)}`,
      })),
    ]);
    render(<Page />, { wrapper });
    expect(
      await screen.findByRole("button", { name: "Missing 10" }),
    ).toBeVisible();
    fireEvent.change(screen.getByRole("searchbox", { name: "Find a secret" }), {
      target: { value: "notion" },
    });
    const dialog = await open();
    expect(dialog.getByText(/Saving your own value discards it/)).toBeVisible();
    expect(
      dialog.getByRole("button", { name: "Approve and save" }),
    ).toBeVisible();
  });
  it("asks before replacement, then refuses to save against changed use", async () => {
    mocks.list.mockResolvedValue([{ ...saved, pending: proposal }]);
    render(<Page />, { wrapper });
    const dialog = await open();
    fireEvent.change(dialog.getByLabelText("New value"), {
      target: { value: "example-replacement" },
    });
    fireEvent.click(dialog.getByRole("button", { name: "Replace value" }));
    const confirm = await screen.findByRole("alertdialog");
    expect(confirm).toHaveTextContent("pending change will apply");
    fireEvent.click(within(confirm).getByRole("button", { name: "Cancel" }));
    queryClient.setQueryData(["secrets"], [{ ...saved, revision: 2 }]);
    expect(await screen.findByText(/This secret changed/)).toBeVisible();
    expect(mocks.setValue).not.toHaveBeenCalled();
  });
  it("clears a value only after confirming that the request will be canceled", async () => {
    mocks.list
      .mockResolvedValueOnce([{ ...saved, pending: proposal }])
      .mockResolvedValue([injectSecret]);
    mocks.deleteValue.mockResolvedValue({ ...injectSecret, revision: 2 });
    render(<Page />, { wrapper });
    const dialog = await open();
    fireEvent.click(dialog.getByRole("button", { name: "Clear value" }));
    const confirm = await screen.findByRole("alertdialog");
    expect(confirm).toHaveTextContent("cancels the pending request");
    expect(mocks.deleteValue).not.toHaveBeenCalled();
    fireEvent.click(
      within(confirm).getByRole("button", { name: "Clear value" }),
    );
    expect(await screen.findByText("Value cleared.")).toBeVisible();
    expect(await screen.findByText("Needs a value")).toBeVisible();
  });
  it("filters and pages 40 requests independently of secrets", async () => {
    const scroll = vi.fn();
    Element.prototype.scrollIntoView = scroll;
    mocks.list.mockResolvedValue(
      Array.from({ length: 40 }, (_, i) => ({
        ...saved,
        key: `key-${String(i)}`,
        description: `Service ${String(i)}`,
        id: `id-${String(i)}`,
        pending: proposal,
      })),
    );
    render(<Page />, { wrapper });
    const list = within(
      await screen.findByRole("region", { name: "To review (40)" }),
    );
    expect(list.getAllByRole("listitem")).toHaveLength(10);
    fireEvent.click(list.getByRole("button", { name: "Next" }));
    expect(list.getByText("11 to 20 of 40")).toBeVisible();
    fireEvent.change(list.getByRole("searchbox"), {
      target: { value: "Service 38" },
    });
    expect(list.getByText("Service 38")).toBeVisible();
    expect(list.getAllByRole("listitem")).toHaveLength(1);
    Reflect.deleteProperty(Element.prototype, "scrollIntoView");
  });
});
