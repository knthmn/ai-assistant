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
import type { WatchSourceDto } from "@/definitions/watch.defn";

import { ConnectionsSection } from "./ConnectionsSection";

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
    await screen.findByText(/Connect Google to use/);
    const dialog = await open("Connect Google");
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
});
