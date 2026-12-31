import { ORPCError } from "@orpc/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  render,
  fireEvent,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vite-plus/test";

import { ComponentTestingProvider } from "@/components/testUtils";
import {
  defaultAccess,
  type ConnectionDto,
} from "@/definitions/connection.defn";
import type { WatchSourceDto } from "@/definitions/watch.defn";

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
const watch = vi.hoisted(() => ({
  list: vi.fn(),
  setPush: vi.fn(),
  removePush: vi.fn(),
}));
vi.mock("@/lib/orpc", () => ({ client: { oauth: mocks, watch } }));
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
const outlook: ConnectionDto = {
  ...example,
  id: "3",
  revision: 4,
  name: "Workshop",
  ref: "outlook/1",
  provider: "outlook",
  personal: false,
  account: "workshop@example.com",
  clientId: "outlook-example",
};
const push = {
  topic: "projects/example-project/topics/gmail",
  serviceAccount: "push@example-project.iam.gserviceaccount.com",
};
const source = (value: WatchSourceDto["push"]): WatchSourceDto => ({
  connectionId: "1",
  endpoint: "https://example.com/api/webhooks/gmail/1",
  push: value,
});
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
    watch.list.mockResolvedValue({ watches: [], sources: [source(null)] });
  });
  it("sets up faster delivery and shows a rejected topic at its field", async () => {
    show([example]);
    const dialog = await open();
    expect(await dialog.findByText("Checked every 5 minutes.")).toBeVisible();
    fireEvent.click(
      dialog.getByRole("button", { name: "Set up faster delivery" }),
    );
    const topic = await screen.findByLabelText("Topic name");
    const save = screen.getByRole("button", { name: "Save" });
    expect(screen.getByText(source(null).endpoint)).toBeVisible();
    expect(save).toBeEnabled();
    fireEvent.click(save);
    expect(topic).toBeInvalid();
    expect(topic).toHaveFocus();
    fireEvent.change(topic, { target: { value: "gmail" } });
    fireEvent.change(screen.getByLabelText("Service account email"), {
      target: { value: push.serviceAccount },
    });
    fireEvent.click(save);
    expect(await screen.findByText(/Enter the full name/)).toBeVisible();
    expect(watch.setPush).not.toHaveBeenCalled();

    watch.setPush.mockRejectedValueOnce(new ORPCError("PUSH_TOPIC_REJECTED"));
    fireEvent.change(topic, { target: { value: push.topic } });
    fireEvent.click(save);
    expect(await screen.findByText(/cannot publish/)).toBeVisible();
    expect(topic).toBeInvalid();
    expect(topic).toHaveFocus();

    watch.setPush.mockResolvedValueOnce(undefined);
    await waitFor(() => {
      expect(save).toBeEnabled();
    });
    fireEvent.click(save);
    expect(await screen.findByText("Faster delivery is on.")).toBeVisible();
    expect(watch.setPush).toHaveBeenLastCalledWith({
      connectionId: "1",
      ...push,
    });
  });
  it("opens the setup of stopped delivery from the list and turns it off", async () => {
    watch.list.mockResolvedValue({
      watches: [],
      sources: [source({ ...push, problem: "account" })],
    });
    show([example]);
    fireEvent.click(
      await screen.findByRole("button", { name: "Edit setup: Example" }),
    );
    expect(await screen.findByText(/another service account/)).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Turn off" }));
    await waitFor(() => {
      expect(watch.removePush).toHaveBeenCalledWith({ connectionId: "1" });
    });
  });
  it("says what happens to watches when Read is off or the account disconnects", async () => {
    watch.list.mockResolvedValue({
      watches: [{ connection: { id: "1" }, problem: null }],
      sources: [source(null)],
    });
    show([example]);
    const dialog = await open();
    await dialog.findByText("Checked every 5 minutes.");
    fireEvent.click(dialog.getByRole("checkbox", { name: "Read" }));
    expect(dialog.getByText(/1 watch pauses while Read is off/)).toBeVisible();
    expect(
      dialog.getByRole("checkbox", { name: "Read" }),
    ).toHaveAccessibleDescription(/1 watch pauses/);
    expect(
      dialog.getByRole("button", { name: "Set up faster delivery" }),
    ).toBeDisabled();
    fireEvent.click(dialog.getByRole("button", { name: "Cancel" }));
    fireEvent.click(
      await screen.findByRole("button", { name: "Actions for Example" }),
    );
    fireEvent.click(
      await screen.findByRole("menuitem", { name: "Disconnect" }),
    );
    expect(await screen.findByText("Its 1 watch is deleted.")).toBeVisible();
  });
  it("does not discard unsaved switches after setting up faster delivery", async () => {
    show([{ ...example, access: { ...defaultAccess, send: true } }]);
    const dialog = await open();
    fireEvent.click(dialog.getByRole("checkbox", { name: "Send" }));
    fireEvent.click(
      await dialog.findByRole("button", { name: "Set up faster delivery" }),
    );
    fireEvent.change(await screen.findByLabelText("Topic name"), {
      target: { value: push.topic },
    });
    fireEvent.change(screen.getByLabelText("Service account email"), {
      target: { value: push.serviceAccount },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(
      await screen.findByRole("checkbox", { name: "Send" }),
    ).not.toBeChecked();
    expect(mocks.changeConnection).not.toHaveBeenCalled();
  });
  it("can revoke Read even if watch lookup stalls", async () => {
    watch.list.mockReturnValue(Promise.withResolvers<unknown>().promise);
    show([example]);
    const dialog = await open();
    fireEvent.click(dialog.getByRole("checkbox", { name: "Read" }));
    expect(dialog.getByText(/Watches pause/)).toBeVisible();
    fireEvent.click(dialog.getByRole("button", { name: "Save" }));
    await waitFor(() => {
      expect(mocks.changeConnection).toHaveBeenCalledWith(
        expect.objectContaining({
          action: "access",
          access: { ...defaultAccess, read: false },
        }),
      );
    });
  });
  it("waits for the watch count before disconnecting", async () => {
    const pending = Promise.withResolvers<unknown>();
    watch.list.mockReturnValue(pending.promise);
    show([example]);
    fireEvent.click(
      await screen.findByRole("button", { name: "Actions for Example" }),
    );
    fireEvent.click(
      await screen.findByRole("menuitem", { name: "Disconnect" }),
    );
    const disconnect = await screen.findByRole("button", {
      name: "Disconnect",
    });
    expect(disconnect).toBeDisabled();
    pending.resolve({
      watches: [{ connection: { id: "1" } }],
      sources: [source(null)],
    });
    expect(await screen.findByText("Its 1 watch is deleted.")).toBeVisible();
    expect(disconnect).toBeEnabled();
    fireEvent.click(disconnect);
    await waitFor(() => {
      expect(mocks.changeConnection).toHaveBeenCalledWith(
        expect.objectContaining({ watchCount: 1 }),
      );
    });
  });
  it("requires both client fields, defaults to Read alone and sends the chosen permissions together", async () => {
    show([]);
    await screen.findByText(/Connect Google or Outlook for mail/);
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
    const disconnect = await screen.findByRole("button", {
      name: "Disconnect",
    });
    await waitFor(() => {
      expect(disconnect).toBeEnabled();
    });
    fireEvent.click(disconnect);
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Google did not confirm",
    );
    expect(
      screen.getByRole("link", { name: "your Google Account" }),
    ).toHaveAttribute("href", "https://myaccount.google.com/connections");
  });
  it("can disconnect an account without watch support while the list is unavailable", async () => {
    watch.list.mockReturnValue(Promise.withResolvers<unknown>().promise);
    show([notion]);
    fireEvent.click(
      await screen.findByRole("button", { name: "Actions for Recipes" }),
    );
    fireEvent.click(
      await screen.findByRole("menuitem", { name: "Disconnect" }),
    );
    const disconnect = await screen.findByRole("button", {
      name: "Disconnect",
    });
    expect(disconnect).toBeEnabled();
    fireEvent.click(disconnect);
    expect(mocks.changeConnection).toHaveBeenCalledWith({
      action: "disconnect",
      id: notion.id,
      revision: notion.revision,
      watchCount: 0,
    });
  });
  it("connects Notion on Android, where Google and Outlook are blocked", async () => {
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
    expect(screen.getByRole("menuitem", { name: /Outlook/ })).toHaveAttribute(
      "aria-disabled",
      "true",
    );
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
    expect(dialog.getByText(/Recipes/)).toBeVisible();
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

  describe("Outlook", () => {
    beforeEach(() => {
      vi.setSystemTime(new Date(2026, 11, 29, 12));
    });
    afterEach(() => {
      vi.useRealTimers();
    });
    it("uses Entra setup and submits the selected expiry and switches", async () => {
      show([]);
      const dialog = await add("Outlook");
      expect(
        dialog.getByRole("link", { name: "Register an app" }),
      ).toHaveAttribute("href", "https://entra.microsoft.com/");
      expect(dialog.getByText(/Azure subscription/)).toBeVisible();
      expect(
        dialog.getByText("https://example.com/oauth/callback"),
      ).toBeVisible();
      expect(
        dialog.getByText(/scripts can also email invitations/),
      ).toBeVisible();
      const submit = dialog.getByRole("button", {
        name: "Continue to Microsoft",
      });
      expect(submit).toBeDisabled();
      fireEvent.change(dialog.getByLabelText("Application (client) ID"), {
        target: { value: outlook.clientId },
      });
      fireEvent.change(dialog.getByLabelText("Client secret"), {
        target: { value: "example-secret" },
      });
      expect(submit).toBeEnabled();
      const expires = dialog.getByLabelText("Secret expires (optional)");
      expect(expires).not.toBeRequired();
      fireEvent.change(expires, { target: { value: "2027-08-14" } });
      fireEvent.click(dialog.getByRole("checkbox", { name: "Change" }));
      fireEvent.click(submit);
      expect(mocks.changeConnection).toHaveBeenCalledWith({
        action: "create",
        provider: "outlook",
        clientId: outlook.clientId,
        clientSecret: "example-secret",
        secretExpires: "2027-08-14",
        access: { ...defaultAccess, write: true },
      });
    });
    it("starts warning at 30 days and replaces just the secret without reusing the old date", async () => {
      show([
        { ...outlook, name: "Later", id: "4", secretExpires: "2027-01-29" },
        { ...outlook, secretExpires: "2027-01-28" },
      ]);
      expect(
        await screen.findByText("Secret expires in 30 days."),
      ).toHaveAttribute("title", "28 January 2027");
      expect(
        screen.queryByRole("button", { name: "Replace secret: Later" }),
      ).toBeNull();
      const dialog = await open(outlook.name);
      expect(dialog.getByText("28 January 2027")).toBeVisible();
      fireEvent.click(dialog.getByRole("button", { name: "Replace secret" }));
      const replace = within(
        await screen.findByRole("dialog", { name: "Replace secret" }),
      );
      expect(replace.queryByLabelText(/client.*ID/i)).toBeNull();
      expect(replace.getByLabelText("Secret expires (optional)")).toHaveValue(
        "",
      );
      fireEvent.change(replace.getByLabelText("Client secret"), {
        target: { value: "replacement" },
      });
      fireEvent.click(replace.getByRole("button", { name: "Save" }));
      expect(mocks.changeConnection).toHaveBeenCalledWith({
        action: "client",
        id: outlook.id,
        revision: outlook.revision,
        clientId: outlook.clientId,
        clientSecret: "replacement",
      });
    });
    it.each([
      ["connected", "2026-12-30", "Secret expires in 1 day."],
      ["connected", "2026-12-29", "Secret expired on 29 December 2026."],
      ["connected", "2026-12-20", "Secret expired on 20 December 2026."],
      ["expired", undefined, "Secret expired."],
      ["expired", "2027-01-05", "Secret expired."],
    ] as const)(
      "shows the replacement action for %s with expiry %s",
      async (status, secretExpires, message) => {
        show([{ ...outlook, status, secretExpires }]);
        expect(await screen.findByText(message)).toBeVisible();
        const dialog = await open("Replace secret: Workshop");
        expect(dialog.getByText(message)).toBeVisible();
      },
    );
    it("distinguishes a rejected client from expiry, requiring sign-in only for a new ID", async () => {
      show([{ ...outlook, status: "client", secretExpires: "2027-01-02" }]);
      expect(
        await screen.findByText("Microsoft rejected the client."),
      ).toBeVisible();
      const dialog = await open("Edit client: Workshop");
      fireEvent.change(dialog.getByLabelText("Client secret"), {
        target: { value: "new-secret" },
      });
      expect(dialog.getByRole("button", { name: "Save" })).toBeEnabled();
      fireEvent.change(dialog.getByLabelText("Application (client) ID"), {
        target: { value: "new-client" },
      });
      fireEvent.change(dialog.getByLabelText("Secret expires (optional)"), {
        target: { value: "2027-12-20" },
      });
      fireEvent.click(dialog.getByRole("button", { name: "Save and sign in" }));
      expect(mocks.changeConnection).toHaveBeenCalledWith({
        action: "client",
        id: outlook.id,
        revision: outlook.revision,
        clientId: "new-client",
        clientSecret: "new-secret",
        secretExpires: "2027-12-20",
      });
    });
    it("saves restrictions before asking to remove the app, then allows signing in again", async () => {
      const access = { ...defaultAccess, commands: true };
      const account: ConnectionDto = {
        ...outlook,
        granted: ["read", "write"],
        access: { ...access, write: true },
      };
      show([account]);
      const dialog = await open(account.name);
      expect(dialog.getByText("Not set")).toBeVisible();
      expect(dialog.queryByText(/Secret expired/)).toBeNull();
      fireEvent.click(dialog.getByRole("checkbox", { name: "Change" }));
      expect(
        dialog.getByText(/save, remove the app in Microsoft/),
      ).toBeVisible();
      expect(
        dialog.getByRole("link", { name: "Open your Microsoft account" }),
      ).toHaveAttribute("href", "https://myapplications.microsoft.com/");
      expect(dialog.queryByRole("button", { name: "Save only" })).toBeNull();
      mocks.connections.mockResolvedValue({
        redirectUri: "https://example.com/oauth/callback",
        connections: [{ ...account, access, revision: 5 }],
      });
      fireEvent.click(dialog.getByRole("button", { name: "Save" }));
      expect(mocks.changeConnection).toHaveBeenCalledWith({
        action: "access",
        id: outlook.id,
        revision: outlook.revision,
        access,
        signIn: false,
      });
      await screen.findByText("Read, Commands");
      const saved = await open(account.name);
      expect(
        saved.getByText(/To end it, remove the app in Microsoft/),
      ).toBeVisible();
      fireEvent.click(saved.getByRole("checkbox", { name: "Use in commands" }));
      expect(saved.queryByText(/Scripts can keep/)).toBeNull();
      fireEvent.click(saved.getByRole("checkbox", { name: "Use in commands" }));
      fireEvent.click(saved.getByRole("button", { name: "Sign in again" }));
      expect(mocks.changeConnection).toHaveBeenLastCalledWith({
        action: "access",
        id: outlook.id,
        revision: 5,
        access,
        signIn: true,
      });
    });
    it("prioritizes a lost sign-in over upcoming expiry and retained access", async () => {
      const access = { ...defaultAccess, commands: true };
      show([
        {
          ...outlook,
          status: "reconnect",
          access,
          granted: ["read", "send"],
          secretExpires: "2027-01-05",
        },
      ]);
      const dialog = await open("Sign in again: Workshop");
      expect(
        dialog.getByText("Sign in again to use this account."),
      ).toBeVisible();
      fireEvent.click(dialog.getByRole("button", { name: "Sign in again" }));
      expect(mocks.changeConnection).toHaveBeenCalledWith({
        action: "access",
        id: outlook.id,
        revision: outlook.revision,
        access,
        signIn: true,
      });
    });
    it("explains that scripts keep reading while Change is on and removing the app cannot prevent it", async () => {
      show([
        {
          ...outlook,
          granted: ["read", "write"],
          access: { read: false, write: true, commands: true, send: false },
        },
      ]);
      const dialog = await open(outlook.name);
      expect(dialog.getByText(/Change lets scripts read/)).toBeVisible();
      expect(dialog.getByText(/email invitations/)).toBeVisible();
      expect(dialog.queryByText(/remove the app in Microsoft/)).toBeNull();
      expect(
        dialog.queryByRole("button", { name: "Sign in again" }),
      ).toBeNull();
    });
    it("requests administrator approval before sign-in", async () => {
      show([{ ...outlook, status: "approval" }]);
      expect(
        await screen.findByText(/Ask your Microsoft administrator/),
      ).toBeVisible();
      expect(
        screen.getByRole("button", { name: "Sign in again: Workshop" }),
      ).toBeEnabled();
    });
    it("only prompts for sign-in when adding ungranted permissions", async () => {
      show([{ ...outlook, granted: ["read", "write"] }]);
      const dialog = await open(outlook.name);
      fireEvent.click(dialog.getByRole("checkbox", { name: "Change" }));
      expect(dialog.getByRole("button", { name: "Save" })).toBeEnabled();
      fireEvent.click(dialog.getByRole("checkbox", { name: "Send" }));
      expect(
        dialog.getByRole("button", { name: "Save and sign in" }),
      ).toBeEnabled();
    });
    it("shows Outlook polling when Microsoft cannot deliver notifications", async () => {
      watch.list.mockResolvedValue({
        watches: [],
        sources: [],
        delayedOutlook: [outlook.id],
      });
      show([outlook]);
      await screen.findByText(
        /Faster delivery is unavailable. Mail is checked every 5 minutes/,
      );
      expect(screen.queryByRole("button", { name: /Edit setup/ })).toBeNull();
      fireEvent.click(screen.getByRole("button", { name: outlook.name }));
      const dialog = within(await screen.findByRole("dialog"));
      expect(dialog.getByText(/Faster delivery is unavailable/)).toBeVisible();
      expect(
        dialog.queryByRole("button", { name: /Set up faster/ }),
      ).toBeNull();
    });
    it("links to personal consent management when disconnecting a personal account", async () => {
      watch.list.mockResolvedValue({
        watches: [{ connection: { id: outlook.id } }],
        sources: [],
      });
      show([{ ...outlook, personal: true }]);
      fireEvent.click(
        await screen.findByRole("button", { name: "Actions for Workshop" }),
      );
      fireEvent.click(
        await screen.findByRole("menuitem", { name: "Disconnect" }),
      );
      const dialog = within(await screen.findByRole("dialog"));
      expect(dialog.getByText(/Microsoft keeps the permission/)).toBeVisible();
      expect(
        dialog.getByRole("link", { name: "Open your Microsoft account" }),
      ).toHaveAttribute("href", "https://account.live.com/consent/Manage");
      await dialog.findByText("Its 1 watch is deleted.");
      fireEvent.click(dialog.getByRole("button", { name: "Disconnect" }));
      expect(mocks.changeConnection).toHaveBeenCalledWith({
        action: "disconnect",
        watchCount: 1,
        id: outlook.id,
        revision: outlook.revision,
      });
    });
  });
});
