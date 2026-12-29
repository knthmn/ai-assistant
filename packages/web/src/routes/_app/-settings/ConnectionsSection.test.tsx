import { ORPCError } from "@orpc/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  render,
  fireEvent,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { ComponentTestingProvider } from "@/components/testUtils";
import {
  defaultAccess,
  type ConnectionDto,
} from "@/definitions/connection.defn";

import { ConnectionsSection } from "./ConnectionsSection";

const notion: ConnectionDto = {
  id: "2",
  revision: 1,
  name: "Recipes",
  ref: "notion/1",
  provider: "notion",
  account: "Example workspace",
  access: { ...defaultAccess, commands: true },
  missing: [],
  status: "connected",
};
const mocks = vi.hoisted(() => ({
  connections: vi.fn(),
  changeConnection: vi.fn(),
  native: vi.fn(() => false),
}));
vi.mock("@/lib/orpc", () => ({ client: { oauth: mocks } }));
vi.mock("@/lib/nativeApp", () => ({ useIsNativeApp: mocks.native }));
const example: ConnectionDto = {
  id: "1",
  revision: 1,
  name: "Example",
  ref: "google/1",
  provider: "google",
  clientId: "web-example",
  account: "example@example.com",
  access: defaultAccess,
  granted: ["read"],
  missing: [],
  status: "connected",
};
function show(items: ConnectionDto[], connectedId?: string) {
  mocks.connections.mockResolvedValue({
    redirectUri: "https://example.com/oauth/callback",
    connections: items,
  });
  render(
    <ComponentTestingProvider>
      <QueryClientProvider client={new QueryClient()}>
        <ConnectionsSection connectedId={connectedId} />
      </QueryClientProvider>
    </ComponentTestingProvider>,
  );
}
async function open(name = "Example") {
  fireEvent.click(await screen.findByRole("button", { name }));
  return within(await screen.findByRole("dialog"));
}
async function add(provider: string) {
  const trigger = await screen.findByRole("button", { name: "Add connection" });
  await waitFor(() => {
    expect(trigger).toBeEnabled();
  });
  fireEvent.click(trigger);
  fireEvent.click(await screen.findByRole("menuitem", { name: provider }));
  return within(await screen.findByRole("dialog"));
}
describe("Connections", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.changeConnection.mockResolvedValue({});
  });
  it("requires both client fields, defaults to Read alone and sends the chosen permissions together", async () => {
    show([]);
    await screen.findByText(/Connect Google for mail/);
    const dialog = await add("Google");
    const submit = dialog.getByRole("button", { name: "Continue to Google" });
    expect(submit).toBeDisabled();
    expect(dialog.getByRole("checkbox", { name: "Read" })).toBeChecked();
    fireEvent.change(dialog.getByLabelText("Client ID"), {
      target: { value: "example" },
    });
    expect(submit).toBeDisabled();
    fireEvent.change(dialog.getByLabelText("Client secret"), {
      target: { value: "example-secret" },
    });
    fireEvent.click(dialog.getByRole("checkbox", { name: "Send" }));
    fireEvent.click(submit);
    await waitFor(() => {
      expect(mocks.changeConnection).toHaveBeenCalledWith({
        action: "create",
        provider: "google",
        clientId: "example",
        clientSecret: "example-secret",
        access: { ...defaultAccess, send: true },
      });
    });
  });
  it("opens the connected account and indicates missing services and new permissions", async () => {
    show([{ ...example, missing: ["calendar"] }], example.id);
    const dialog = within(await screen.findByRole("dialog"));
    expect(dialog.getByText("Missing calendar permissions.")).toBeVisible();
    expect(dialog.getByText(example.ref)).toBeVisible();
    fireEvent.click(dialog.getByRole("checkbox", { name: "Send" }));
    fireEvent.click(dialog.getByRole("button", { name: "Save and sign in" }));
    await waitFor(() => {
      expect(mocks.changeConnection).toHaveBeenCalledWith({
        action: "access",
        id: "1",
        revision: 1,
        signIn: true,
        access: { ...defaultAccess, send: true },
      });
    });
  });
  it("allows saving restrictions without sign-in on Android and warns about retained script access", async () => {
    mocks.native.mockReturnValue(true);
    show([{ ...example, access: { ...defaultAccess, commands: true } }]);
    const dialog = await open();
    expect(screen.getByText(/scripts can also send/i)).toBeVisible();
    fireEvent.click(dialog.getByRole("checkbox", { name: "Read" }));
    expect(dialog.getByText(/Scripts keep/)).toBeVisible();
    expect(
      dialog.getByRole("button", { name: "Save and sign in" }),
    ).toBeDisabled();
    fireEvent.click(dialog.getByRole("button", { name: "Save only" }));
    await waitFor(() => {
      expect(mocks.changeConnection).toHaveBeenCalledWith({
        action: "access",
        id: "1",
        revision: 1,
        signIn: false,
        access: { ...defaultAccess, commands: true, read: false },
      });
    });
  });
  it("prioritizes accounts with problems and searches across pages", async () => {
    show([
      ...Array.from({ length: 39 }, (_, index) => ({
        ...example,
        id: String(index + 2),
        name: `Page ${String(index)}`,
      })),
      { ...example, status: "client" },
    ]);
    expect(await screen.findByText(example.name)).toBeVisible();
    expect(screen.queryByText("Page 38")).toBeNull();
    fireEvent.change(screen.getByRole("searchbox"), {
      target: { value: "Page 38" },
    });
    expect(screen.getByText("Page 38")).toBeVisible();
  });
  it("keeps the redirect busy and releases the controls on page restore", async () => {
    mocks.changeConnection.mockResolvedValue({ url: "#sign-in" });
    show([example]);
    const dialog = await open();
    fireEvent.click(dialog.getByRole("checkbox", { name: "Change" }));
    fireEvent.click(dialog.getByRole("button", { name: "Save and sign in" }));
    await waitFor(() => {
      expect(window.location.hash).toBe("#sign-in");
    });
    expect(dialog.getByRole("button", { name: "Saving…" })).toBeDisabled();
    expect(dialog.getByRole("button", { name: "Cancel" })).toBeEnabled();
    fireEvent(window, new PageTransitionEvent("pageshow", { persisted: true }));
    expect(
      dialog.getByRole("button", { name: "Save and sign in" }),
    ).toBeEnabled();
    window.history.replaceState(null, "", "/");
  });
  it("refreshes saved changes if the sign-in redirect is cancelled", async () => {
    mocks.changeConnection.mockResolvedValue({ url: "#sign-in" });
    show([example]);
    const dialog = await open();
    mocks.connections.mockResolvedValue({
      redirectUri: "https://example.com/oauth/callback",
      connections: [{ ...example, name: "Updated", revision: 2 }],
    });
    fireEvent.click(dialog.getByRole("checkbox", { name: "Change" }));
    fireEvent.click(dialog.getByRole("button", { name: "Save and sign in" }));
    await waitFor(() => {
      expect(window.location.hash).toBe("#sign-in");
    });
    fireEvent.click(dialog.getByRole("button", { name: "Cancel" }));
    expect(
      await screen.findByRole("button", { name: "Updated" }),
    ).toBeVisible();
    window.history.replaceState(null, "", "/");
  });
  it("announces failed revocation and links to Google account permissions", async () => {
    mocks.changeConnection.mockResolvedValue({ revocationFailed: true });
    show([example]);
    fireEvent.click(
      await screen.findByRole("button", { name: "Actions for Example" }),
    );
    fireEvent.click(
      await screen.findByRole("menuitem", { name: "Disconnect" }),
    );
    fireEvent.click(await screen.findByRole("button", { name: "Disconnect" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Google did not confirm",
    );
    expect(
      screen.getByRole("link", { name: "your Google Account" }),
    ).toHaveAttribute("href", "https://myaccount.google.com/connections");
  });
  it("connects Notion on Android, where only the Google choice is blocked", async () => {
    mocks.native.mockReturnValue(true);
    show([]);
    const dialog = await add("Notion");
    const submit = dialog.getByRole("button", { name: "Connect" });
    expect(submit).toBeDisabled();
    expect(dialog.queryByRole("checkbox", { name: "Send" })).toBeNull();
    expect(dialog.getByText(/even when Read and Change are off/)).toBeVisible();
    fireEvent.change(dialog.getByLabelText("API token"), {
      target: { value: " example-token " },
    });
    fireEvent.click(submit);
    await waitFor(() => {
      expect(mocks.changeConnection).toHaveBeenCalledWith({
        action: "connect",
        provider: "notion",
        token: "example-token",
        access: defaultAccess,
      });
    });
    expect(await screen.findByText("Connected.")).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Add connection" }));
    expect(
      await screen.findByRole("menuitem", { name: /Google/ }),
    ).toHaveAttribute("aria-disabled", "true");
  });
  it.each([
    ["OAUTH_RECONNECT", /Notion rejected this token/],
    ["OAUTH_INVALID", /personal access token/],
    ["OAUTH_UPSTREAM", /Could not check the token/],
  ] as const)("keeps the token after %s", async (code, message) => {
    mocks.changeConnection.mockRejectedValue(
      new ORPCError(code, { defined: true }),
    );
    show([]);
    const dialog = await add("Notion");
    const input = dialog.getByLabelText("API token");
    fireEvent.change(input, { target: { value: "example-token" } });
    fireEvent.click(dialog.getByRole("button", { name: "Connect" }));
    expect((await dialog.findByRole("alert")).textContent).toMatch(message);
    expect(input).toHaveValue("example-token");
    expect(input).toHaveFocus();
  });
  it("opens the existing connection when the bot is already added", async () => {
    mocks.changeConnection.mockResolvedValue({ existingId: notion.id });
    show([notion]);
    const dialog = await add("Notion");
    fireEvent.change(dialog.getByLabelText("API token"), {
      target: { value: "example-token" },
    });
    fireEvent.click(dialog.getByRole("button", { name: "Connect" }));
    fireEvent.click(
      await dialog.findByRole("button", { name: "Open Recipes" }),
    );
    const details = within(await screen.findByRole("dialog"));
    expect(details.getByText("notion/1")).toBeVisible();
    fireEvent.click(details.getByRole("checkbox", { name: "Read" }));
    expect(details.getByRole("button", { name: "Save" })).toBeEnabled();
    expect(details.queryByText(/Scripts keep/)).toBeNull();
  });
  it("replaces a rejected token and offers to add the token of another bot", async () => {
    mocks.changeConnection.mockRejectedValue(
      new ORPCError("OAUTH_IDENTITY_MISMATCH", { defined: true }),
    );
    show([{ ...notion, status: "reconnect" }]);
    expect(await screen.findByText("Notion rejected the token.")).toBeVisible();
    const dialog = await open("Replace token: Recipes");
    expect(dialog.getByText(/Example workspace/)).toBeVisible();
    fireEvent.change(dialog.getByLabelText("API token"), {
      target: { value: "other-token" },
    });
    fireEvent.click(dialog.getByRole("button", { name: "Save" }));
    fireEvent.click(
      await dialog.findByRole("button", { name: "Add it as a new connection" }),
    );
    expect(mocks.changeConnection).toHaveBeenCalledWith({
      action: "token",
      id: "2",
      revision: 1,
      token: "other-token",
    });
    const connect = within(await screen.findByRole("dialog"));
    expect(connect.getByLabelText("API token")).toHaveValue("other-token");
    expect(connect.getByRole("button", { name: "Connect" })).toBeEnabled();
  });
});
