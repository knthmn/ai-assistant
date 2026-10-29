import { ORPCError } from "@orpc/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { Activity, type ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { ComponentTestingProvider } from "@/components/testUtils";
import type {
  OAuthAccountDto,
  OAuthConfiguration,
  OAuthIntegrationDto,
} from "@/definitions/oauth.defn";

import { OAuthSection } from "./OAuthSection";

const mocks = vi.hoisted(() => ({
  list: vi.fn(),
  approve: vi.fn(),
  reject: vi.fn(),
  setClient: vi.fn(),
  clearClientSecret: vi.fn(),
  disableReveal: vi.fn(),
  startConnect: vi.fn(),
  renameAccount: vi.fn(),
  disconnectAccount: vi.fn(),
  removeIntegration: vi.fn(),
  useIsNativeApp: vi.fn(() => false),
}));

vi.mock("@/lib/nativeApp", () => ({ useIsNativeApp: mocks.useIsNativeApp }));

vi.mock("@/lib/orpc", () => ({ client: { oauth: mocks } }));
vi.mock("@tanstack/react-router", () => ({
  Link: ({ children }: { children: ReactNode }) => <a href="/">{children}</a>,
}));

const configuration: OAuthConfiguration = {
  discoveryUrl: null,
  authorizationEndpoint: "https://identity.example/authorize",
  tokenEndpoint: "https://identity.example/token",
  revocationEndpoint: "https://identity.example/revoke",
  clientAuth: "client_secret_basic",
  pkce: true,
  authorizationParams: { audience: "mail" },
  codeParams: {},
  refreshParams: {},
  requestFormat: "form",
  headers: { Accept: "application/json" },
  scopeSeparator: "space",
  protocolScopes: ["offline_access"],
  scopeResponseSeparator: "space",
  scopeNormalization: {
    removePrefix: null,
    aliases: {},
    caseSensitive: true,
  },
  tokenResponse: {
    accessTokenPath: ["access_token"],
    refreshTokenPath: ["refresh_token"],
    expiresInPath: ["expires_in"],
    scopesPath: ["scope"],
    tokenTypePath: ["token_type"],
    idTokenPath: ["id_token"],
    success: null,
  },
  reconnectErrors: [],
  lifetime: { mode: "expires_in" },
  identity: { type: "none" },
  apiHosts: ["*.example.com"],
  allowReveal: false,
};

const integration: OAuthIntegrationDto = {
  id: "integration-1",
  key: "example-mail",
  description: "Example Mail",
  scopes: ["mail.read", "mail.send"],
  activeConfiguration: configuration,
  pendingConfiguration: { ...configuration, allowReveal: true },
  clientId: "saved-client-id",
  clientSecretSet: true,
  revision: 4,
  accounts: [],
};

const account: OAuthAccountDto = {
  id: "account-1",
  revision: 2,
  ref: "oauth:example-mail/1",
  name: "Ada",
  needsName: false,
  identityVerified: true,
  grantedScopes: ["mail.read"],
  missingScopes: ["mail.send"],
  status: "connected",
  lastError: "grant_rejected",
  lastErrorAt: null,
  expiresAt: null,
};

const ready: OAuthIntegrationDto = {
  ...integration,
  pendingConfiguration: null,
  accounts: [account],
};

function listOnce(...lists: OAuthIntegrationDto[][]) {
  for (const integrations of lists) {
    mocks.list.mockResolvedValueOnce({
      redirectUri: "https://assistant.example/oauth/callback",
      integrations,
    });
  }
}

function defined(code: string) {
  return new ORPCError(code, { defined: true, data: { message: "private" } });
}

let queryClient: QueryClient;

async function expand(name = "Example Mail") {
  fireEvent.click(await screen.findByRole("button", { name }));
}

async function openMenu(name: string) {
  fireEvent.click(
    await screen.findByRole("button", { name: `Actions for ${name}` }),
  );
}

async function chooseMenuItem(name: string) {
  fireEvent.click(await screen.findByRole("menuitem", { name }));
}

async function editClient() {
  fireEvent.click(
    await screen.findByRole("button", { name: "Edit client registration" }),
  );
}

function wrapper({ children }: { children: ReactNode }) {
  return (
    <ComponentTestingProvider>
      <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
    </ComponentTestingProvider>
  );
}

describe("OAuthSection", () => {
  beforeEach(() => {
    for (const mock of Object.values(mocks)) mock.mockReset();
    queryClient = new QueryClient({
      defaultOptions: {
        queries: { retry: false },
        mutations: { retry: false },
      },
    });
    mocks.list.mockResolvedValue({
      redirectUri: "https://assistant.example/oauth/callback",
      integrations: [integration],
    });
    mocks.approve.mockResolvedValue({
      ...integration,
      activeConfiguration: integration.pendingConfiguration,
      pendingConfiguration: null,
      revision: 5,
    });
    mocks.setClient.mockResolvedValue({ ...integration, revision: 5 });
    mocks.clearClientSecret.mockResolvedValue({
      ...integration,
      clientSecretSet: false,
      revision: 5,
    });
  });

  it("shows the concrete configuration, pending diff, and security warnings", async () => {
    render(<OAuthSection />, { wrapper });

    const item = within(
      await screen.findByRole("article", { name: "Example Mail" }),
    );
    expect(item.getByText("example-mail")).toBeVisible();
    const scopes = item.getByRole("region", { name: "Requested scopes" });
    expect(
      within(scopes)
        .getAllByRole("listitem")
        .map((scope) => scope.textContent),
    ).toEqual(["mail.read", "mail.send"]);
    expect(item.getByText("Change requested")).toBeVisible();
    expect(item.getByText("saved-client-id")).toBeVisible();
    await editClient();
    expect(
      item.getByText("https://assistant.example/oauth/callback"),
    ).toBeVisible();
    expect(item.getByText("Configuration change to approve")).toBeVisible();
    expect(item.getByText(/machine can read the access token/)).toBeVisible();
    fireEvent.click(item.getByText("Approved configuration"));
    expect(item.getByText("https://identity.example/authorize")).toBeVisible();
    expect(item.getAllByText(/wildcard also matches subdomains/)).toHaveLength(
      2,
    );
  });

  it("approves the exact displayed revision", async () => {
    render(<OAuthSection />, { wrapper });

    fireEvent.click(
      await screen.findByRole("button", { name: "Approve configuration" }),
    );

    await waitFor(() => {
      expect(mocks.approve).toHaveBeenCalledWith({
        id: "integration-1",
        revision: 4,
      });
    });
  });

  it("submits a replacement client secret without retaining it", async () => {
    render(<OAuthSection />, { wrapper });
    await editClient();

    const clientId = await screen.findByLabelText("Client ID");
    const secret = screen.getByLabelText("Client secret");
    fireEvent.change(clientId, { target: { value: "new-client-id" } });
    fireEvent.change(secret, { target: { value: "sensitive-client-secret" } });
    fireEvent.click(
      screen.getByRole("button", { name: "Save client settings" }),
    );

    await waitFor(() => {
      expect(mocks.setClient).toHaveBeenCalledWith({
        id: "integration-1",
        revision: 4,
        clientId: "new-client-id",
        clientSecret: "sensitive-client-secret",
      });
    });
    expect(secret).toHaveValue("");
    expect(JSON.stringify(queryClient.getQueryCache().getAll())).not.toContain(
      "sensitive-client-secret",
    );
  });

  it("omits a blank saved secret and clears edits on cancel", async () => {
    render(<OAuthSection />, { wrapper });
    await editClient();

    const secret = await screen.findByLabelText("Client secret");
    fireEvent.click(
      screen.getByRole("button", { name: "Save client settings" }),
    );
    await waitFor(() => {
      expect(mocks.setClient).toHaveBeenCalledWith({
        id: "integration-1",
        revision: 4,
        clientId: "saved-client-id",
      });
    });

    fireEvent.change(secret, { target: { value: "discard-me" } });
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(secret).toHaveValue("");
  });

  it("shows a field error for a client secret that is too long", async () => {
    render(<OAuthSection />, { wrapper });
    await editClient();

    const secret = await screen.findByLabelText("Client secret");
    fireEvent.change(secret, { target: { value: "x".repeat(16_385) } });
    fireEvent.click(
      screen.getByRole("button", { name: "Save client settings" }),
    );

    expect(secret).toHaveAttribute("aria-invalid", "true");
    expect(secret).toHaveAccessibleDescription(
      /client secret of at most 16,384 characters/,
    );
    expect(secret).toHaveFocus();
    expect(mocks.setClient).not.toHaveBeenCalled();
  });

  it("clears the client secret when React Activity hides Settings", async () => {
    const view = render(
      <Activity mode="visible">
        <OAuthSection />
      </Activity>,
      { wrapper },
    );
    await editClient();
    const secret = await screen.findByLabelText("Client secret");
    fireEvent.change(secret, { target: { value: "never-retain-this" } });

    view.rerender(
      <Activity mode="hidden">
        <OAuthSection />
      </Activity>,
    );

    expect(secret).toHaveValue("");
  });

  it("keeps the removal outcome after the integration disappears", async () => {
    listOnce([ready], []);
    mocks.removeIntegration.mockResolvedValue({ revocationFailed: true });
    render(<OAuthSection />, { wrapper });
    await expand();

    await openMenu("Example Mail");
    await chooseMenuItem("Remove OAuth integration");
    const dialog = await screen.findByRole("alertdialog");
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Remove OAuth integration" }),
    );

    const status = await screen.findByText(/some provider revocations failed/);
    await waitFor(() => {
      expect(screen.queryByRole("article")).toBeNull();
    });
    expect(status).toBeVisible();
    expect(status.parentElement).toHaveFocus();
  });

  it("keeps the disconnect outcome after the account disappears", async () => {
    listOnce([ready], [{ ...ready, accounts: [] }]);
    mocks.disconnectAccount.mockResolvedValue({ revocationFailed: true });
    render(<OAuthSection />, { wrapper });
    await expand();

    await screen.findByRole("article", { name: "Ada" });
    await openMenu("Ada");
    await chooseMenuItem("Disconnect account");
    fireEvent.click(
      within(await screen.findByRole("alertdialog")).getByRole("button", {
        name: "Disconnect account",
      }),
    );

    const status = await screen.findByText(/provider revocation failed/);
    await waitFor(() => {
      expect(screen.queryByRole("article", { name: "Ada" })).toBeNull();
    });
    expect(status).toHaveFocus();
    expect(mocks.disconnectAccount).toHaveBeenCalledWith({
      id: "account-1",
      revision: 2,
    });
  });

  it("moves focus to the outcome after approval", async () => {
    render(<OAuthSection />, { wrapper });

    fireEvent.click(
      await screen.findByRole("button", { name: "Approve configuration" }),
    );

    expect(await screen.findByText("Configuration approved.")).toHaveFocus();
  });

  it("validates an empty client ID and keeps the typed secret", async () => {
    render(<OAuthSection />, { wrapper });
    await editClient();

    const clientId = await screen.findByLabelText("Client ID");
    const secret = screen.getByLabelText("Client secret");
    fireEvent.change(clientId, { target: { value: "  " } });
    fireEvent.change(secret, { target: { value: "keep-me" } });
    fireEvent.click(
      screen.getByRole("button", { name: "Save client settings" }),
    );

    expect(clientId).toHaveAttribute("aria-invalid", "true");
    expect(clientId).toHaveAccessibleDescription("Enter the client ID.");
    expect(clientId).toHaveFocus();
    expect(secret).toHaveValue("keep-me");
    expect(mocks.setClient).not.toHaveBeenCalled();
  });

  it("reports a concurrent client change without clearing the secret", async () => {
    mocks.setClient.mockRejectedValue(defined("OAUTH_CHANGED"));
    render(<OAuthSection />, { wrapper });
    await editClient();

    const secret = await screen.findByLabelText("Client secret");
    fireEvent.change(secret, { target: { value: "keep-me" } });
    fireEvent.click(
      screen.getByRole("button", { name: "Save client settings" }),
    );

    expect(
      await screen.findByText(/changed while you were editing it/),
    ).toHaveFocus();
    expect(secret).toHaveValue("keep-me");
  });

  it("asks for confirmation before changing the client ID of linked accounts", async () => {
    listOnce([ready]);
    render(<OAuthSection />, { wrapper });
    await expand();
    await editClient();

    fireEvent.change(await screen.findByLabelText("Client ID"), {
      target: { value: "other-client" },
    });
    fireEvent.click(
      screen.getByRole("button", { name: "Save client settings" }),
    );

    const dialog = await screen.findByRole("alertdialog", {
      name: "Change the client ID?",
    });
    expect(dialog.textContent).toMatch(/linked account is disconnected/);
    expect(mocks.setClient).not.toHaveBeenCalled();
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Change client ID" }),
    );
    await waitFor(() => {
      expect(mocks.setClient).toHaveBeenCalledWith({
        id: "integration-1",
        revision: 4,
        clientId: "other-client",
      });
    });
  });

  it("warns when approval disconnects accounts or sends the secret to a new host", async () => {
    listOnce([
      {
        ...ready,
        pendingConfiguration: {
          ...configuration,
          tokenEndpoint: "https://tokens.example.net/token",
        },
      },
    ]);
    render(<OAuthSection />, { wrapper });

    const proposal = await screen.findByRole("region", {
      name: "Configuration change to approve",
    });
    expect(proposal.textContent).toMatch(
      /disconnects the linked account\. It must reconnect/,
    );
    expect(proposal.textContent).toMatch(
      /sends the saved client secret to tokens\.example\.net/,
    );
  });

  it("does not warn about reconnecting for host-only changes", async () => {
    listOnce([
      {
        ...ready,
        pendingConfiguration: {
          ...configuration,
          apiHosts: ["api.example.com"],
        },
      },
    ]);
    render(<OAuthSection />, { wrapper });

    const proposal = await screen.findByRole("region", {
      name: "Configuration change to approve",
    });
    expect(proposal.textContent).not.toMatch(/must reconnect/);
    expect(proposal.textContent).not.toMatch(/client secret/);
  });

  it("warns that reconnect cannot verify the identity and shows a localized last error", async () => {
    listOnce([
      {
        ...ready,
        accounts: ready.accounts.map((account) => ({
          ...account,
          identityVerified: false,
        })),
      },
    ]);
    render(<OAuthSection />, { wrapper });
    await expand();

    const ada = await screen.findByRole("article", { name: "Ada" });
    expect(
      within(ada).queryByRole("button", { name: "Reconnect account" }),
    ).toBeNull();
    await openMenu("Ada");
    expect(
      await screen.findByRole("menuitem", { name: "Reconnect account" }),
    ).toHaveAccessibleDescription(/sign in with the same account at the/);
    expect(ada.textContent).toMatch(/rejected the saved authorization/);
    expect(ada.querySelector("h5")).toHaveTextContent("Ada");
  });

  it("validates an empty account name", async () => {
    listOnce([ready]);
    render(<OAuthSection />, { wrapper });
    await expand();

    const ada = await screen.findByRole("article", { name: "Ada" });
    await openMenu("Ada");
    await chooseMenuItem("Rename account");
    const name = within(ada).getByLabelText("Account name");
    await waitFor(() => {
      expect(name).toHaveFocus();
    });
    fireEvent.change(name, { target: { value: " " } });
    fireEvent.click(
      within(ada).getByRole("button", { name: "Save account name" }),
    );

    expect(name).toHaveAttribute("aria-invalid", "true");
    expect(name).toHaveAccessibleDescription("Enter an account name.");
    expect(mocks.renameAccount).not.toHaveBeenCalled();
  });

  it("lists account scopes and shows Reconnect only when it is required", async () => {
    listOnce([
      {
        ...ready,
        accounts: [{ ...account, status: "reconnect" as const }],
      },
    ]);
    render(<OAuthSection />, { wrapper });

    const ada = await screen.findByRole("article", { name: "Ada" });
    fireEvent.click(
      within(ada).getByRole("button", { name: "Granted scopes (1)" }),
    );
    expect(
      within(ada).getByRole("list", { name: "Granted scopes" }).textContent,
    ).toBe("mail.read");
    expect(
      within(ada).getByRole("list", { name: "Missing requested scopes" })
        .textContent,
    ).toBe("mail.send");
    expect(within(ada).getByText("Reconnect required")).toBeVisible();
    mocks.startConnect.mockReturnValue(new Promise(() => {}));
    fireEvent.click(
      within(ada).getByRole("button", { name: "Reconnect account" }),
    );
    await waitFor(() => {
      expect(mocks.startConnect).toHaveBeenCalledWith({
        integrationId: "integration-1",
        accountId: "account-1",
      });
    });
    await openMenu("Ada");
    expect(
      screen.queryByRole("menuitem", { name: "Reconnect account" }),
    ).toBeNull();
  });

  it("tells the user to connect accounts in a browser in the app", async () => {
    mocks.useIsNativeApp.mockReturnValue(true);
    listOnce([
      {
        ...ready,
        accounts: [{ ...account, status: "reconnect" as const }],
      },
    ]);
    render(<OAuthSection />, { wrapper });

    expect(
      await screen.findByText(/Open this page in a browser to connect/),
    ).toBeVisible();
    const ada = await screen.findByRole("article", { name: "Ada" });
    expect(
      within(ada).queryByRole("button", { name: "Reconnect account" }),
    ).toBeNull();
    expect(
      screen.queryByRole("button", { name: "Connect account" }),
    ).toBeNull();
  });

  it("disables reveal access from the menu of a collapsed integration and shows the outcome", async () => {
    const revealing = {
      ...ready,
      activeConfiguration: { ...configuration, allowReveal: true },
    };
    listOnce([revealing], [revealing]);
    mocks.disableReveal.mockResolvedValue({});
    render(<OAuthSection />, { wrapper });

    expect(
      await screen.findByRole("button", { name: "Example Mail" }),
    ).toHaveAttribute("aria-expanded", "false");
    await openMenu("Example Mail");
    await chooseMenuItem("Disable reveal access");

    const outcome = await screen.findByText("Reveal access disabled.");
    await waitFor(() => {
      expect(outcome).toHaveFocus();
    });
    expect(mocks.disableReveal).toHaveBeenCalledWith({
      id: "integration-1",
      revision: 4,
    });
  });

  it("offers reveal access only when it is enabled", async () => {
    listOnce([ready]);
    render(<OAuthSection />, { wrapper });

    await openMenu("Example Mail");
    expect(
      await screen.findByRole("menuitem", { name: "Remove OAuth integration" }),
    ).toBeVisible();
    expect(
      screen.queryByRole("menuitem", { name: "Disable reveal access" }),
    ).toBeNull();
  });

  it("clears the saved client secret from the button next to the field", async () => {
    render(<OAuthSection />, { wrapper });
    await editClient();

    expect(await screen.findByLabelText("Client secret")).toHaveAttribute(
      "placeholder",
      "••••••••",
    );
    fireEvent.click(
      screen.getByRole("button", { name: "Clear client secret" }),
    );
    fireEvent.click(
      within(await screen.findByRole("alertdialog")).getByRole("button", {
        name: "Clear client secret",
      }),
    );

    expect(await screen.findByText("Client secret cleared.")).toHaveFocus();
    expect(mocks.clearClientSecret).toHaveBeenCalledWith({
      id: "integration-1",
      revision: 4,
    });
  });

  it("reports a failed copy with its own message", async () => {
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText: vi.fn().mockRejectedValue(new Error("denied")) },
    });
    render(<OAuthSection />, { wrapper });
    await editClient();

    fireEvent.click(
      await screen.findByRole("button", { name: "Copy redirect URI" }),
    );

    expect(await screen.findByText(/copy it manually/)).toBeVisible();
  });

  it("keeps the disabled Connect button focusable and describes the reason", async () => {
    listOnce([{ ...integration, activeConfiguration: null }]);
    render(<OAuthSection />, { wrapper });

    const connect = await screen.findByRole("button", {
      name: "Connect account",
    });
    expect(connect).toHaveAttribute("aria-disabled", "true");
    expect(connect).not.toHaveAttribute("disabled");
    expect(connect).toHaveAccessibleDescription(
      "Approve the configuration before connecting an account.",
    );
  });

  it("collapses an integration that needs no action and summarizes it", async () => {
    listOnce([ready]);
    render(<OAuthSection />, { wrapper });

    const title = await screen.findByRole("button", { name: "Example Mail" });
    expect(title).toHaveAccessibleDescription("1 account");
    expect(screen.queryByText("Linked accounts")).toBeNull();
    fireEvent.click(title);
    expect(screen.getByText("Linked accounts")).toBeVisible();
    expect(screen.queryByLabelText("Client ID")).toBeNull();
  });

  it.each([
    [{ ...integration, activeConfiguration: null }, "Needs approval"],
    [{ ...ready, clientId: null }, "Needs client ID"],
    [{ ...ready, clientSecretSet: false }, "Needs client secret"],
    [
      { ...ready, accounts: [{ ...account, status: "reconnect" as const }] },
      "Account needs attention",
    ],
    [
      { ...ready, accounts: [{ ...account, needsName: true }] },
      "Account needs attention",
    ],
  ])("opens an integration that needs action (%#)", async (item, status) => {
    listOnce([item]);
    render(<OAuthSection />, { wrapper });

    expect(
      await screen.findByRole("button", { name: "Example Mail" }),
    ).toHaveAccessibleDescription(status);
    expect(screen.getByText("Linked accounts")).toBeVisible();
  });

  it("shows the client form directly while the client is incomplete", async () => {
    listOnce([{ ...ready, clientId: null }]);
    render(<OAuthSection />, { wrapper });

    expect(await screen.findByLabelText("Client ID")).toBeVisible();
    expect(
      screen.queryByRole("button", { name: "Edit client registration" }),
    ).toBeNull();
  });

  it("announces and focuses a newly connected account", async () => {
    const onConnectedShown = vi.fn();
    const scrollIntoView = vi.fn();
    Element.prototype.scrollIntoView = scrollIntoView;
    listOnce([ready]);
    render(
      <OAuthSection
        connectedIntegrationId="integration-1"
        onConnectedShown={onConnectedShown}
      />,
      { wrapper },
    );

    expect(await screen.findByText("Account connected.")).toHaveFocus();
    expect(scrollIntoView).toHaveBeenCalled();
    expect(onConnectedShown).toHaveBeenCalledTimes(1);
    Reflect.deleteProperty(Element.prototype, "scrollIntoView");
  });
});
