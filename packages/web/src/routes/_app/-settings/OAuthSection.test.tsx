import { ORPCError } from "@orpc/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { Activity, type ReactNode, useState } from "react";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { ComponentTestingProvider } from "@/components/testUtils";
import type {
  OAuthAccountDto,
  OAuthConfiguration,
  OAuthIntegrationDto,
} from "@/definitions/oauth.defn";

import { ApprovalList, type Review } from "./ApprovalList";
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

vi.mock("@/lib/orpc", () => ({
  client: { oauth: mocks, secret: { list: () => Promise.resolve([]) } },
}));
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

function Page() {
  const [review, setReview] = useState<Review | null>(null);
  return (
    <>
      <ApprovalList review={review} onReview={setReview} />
      <OAuthSection onReview={setReview} />
    </>
  );
}
async function reviewService() {
  fireEvent.click(
    await screen.findByRole("button", { name: /Review Example Mail:/ }),
  );
  return screen.findByRole("dialog");
}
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
  if (!screen.queryByRole("dialog")) await expand();
  fireEvent.click(await screen.findByRole("button", { name: "Edit client" }));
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
    render(<Page />, { wrapper });

    await expand();
    const item = within(
      await screen.findByRole("dialog", { name: "Example Mail" }),
    );
    expect(item.getByText("example-mail")).toBeVisible();
    fireEvent.click(
      item.getByRole("button", { name: "Asks for 2 permissions" }),
    );
    expect(
      item.getByRole("list", { name: "Requested scopes" }),
    ).toHaveTextContent("mail.readmail.send");
    expect(item.getByText("saved-client-id")).toBeVisible();
    expect(
      item.getByText("https://assistant.example/oauth/callback"),
    ).toBeVisible();
    fireEvent.click(item.getByText("All approved settings"));
    expect(item.getByText("https://identity.example/authorize")).toBeVisible();
    fireEvent.click(item.getByRole("button", { name: "Review" }));
    const dialog = within(await screen.findByRole("dialog"));
    expect(dialog.getByText(/machine can read the access token/)).toBeVisible();
    expect(dialog.getByText(/wildcard also matches subdomains/)).toBeVisible();
    expect(dialog.getByText("Enabled")).toBeVisible();
  });
  it("approves the exact displayed revision", async () => {
    render(<Page />, { wrapper });

    await reviewService();
    fireEvent.click(await screen.findByRole("button", { name: "Approve" }));

    await waitFor(() => {
      expect(mocks.approve).toHaveBeenCalledWith({
        id: "integration-1",
        revision: 4,
      });
    });
  });

  it("submits a replacement client secret without retaining it", async () => {
    render(<Page />, { wrapper });
    await editClient();

    const clientId = await screen.findByLabelText("Client ID");
    const secret = screen.getByLabelText("Client secret");
    fireEvent.change(clientId, { target: { value: "new-client-id" } });
    fireEvent.change(secret, { target: { value: "sensitive-client-secret" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(mocks.setClient).not.toHaveBeenCalled();
    const confirm = await screen.findByRole("alertdialog");
    expect(confirm).toHaveTextContent("cannot be restored");
    fireEvent.click(
      within(confirm).getByRole("button", { name: "Replace client secret" }),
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
    render(<Page />, { wrapper });
    await editClient();

    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => {
      expect(mocks.setClient).toHaveBeenCalledWith({
        id: "integration-1",
        revision: 4,
        clientId: "saved-client-id",
      });
    });

    await screen.findByText("Client settings saved.");
    await editClient();
    const draft = await screen.findByLabelText("Client secret");
    fireEvent.change(draft, { target: { value: "discard-me" } });
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(draft).toHaveValue("");
  });

  it("shows a field error for a client secret that is too long", async () => {
    render(<Page />, { wrapper });
    await editClient();

    const secret = await screen.findByLabelText("Client secret");
    fireEvent.change(secret, { target: { value: "x".repeat(16_385) } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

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
        <Page />
      </Activity>,
      { wrapper },
    );
    await editClient();
    const secret = await screen.findByLabelText("Client secret");
    fireEvent.change(secret, { target: { value: "never-retain-this" } });

    view.rerender(
      <Activity mode="hidden">
        <Page />
      </Activity>,
    );

    expect(secret).toHaveValue("");
  });

  it("keeps the removal outcome after the integration disappears", async () => {
    listOnce([ready], []);
    mocks.removeIntegration.mockResolvedValue({ revocationFailed: true });
    render(<Page />, { wrapper });

    await openMenu("Example Mail");
    await chooseMenuItem("Remove service");
    const dialog = await screen.findByRole("alertdialog");
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Remove service" }),
    );

    const status = await screen.findByText(/some provider revocations failed/);
    await waitFor(() => {
      expect(screen.queryByRole("button", { name: "Example Mail" })).toBeNull();
    });
    expect(status).toBeVisible();
    expect(status).toHaveFocus();
  });

  it("does not close a different client while removing a service", async () => {
    const other = {
      ...ready,
      id: "other",
      key: "example-calendar",
      description: "Example Calendar",
      accounts: [],
    };
    listOnce([ready, other], [other]);
    const removal = Promise.withResolvers<{ revocationFailed: boolean }>();
    mocks.removeIntegration.mockReturnValue(removal.promise);
    render(<Page />, { wrapper });
    await openMenu("Example Mail");
    await chooseMenuItem("Remove service");
    const dialog = await screen.findByRole("alertdialog");
    expect(dialog).toHaveTextContent("example-mail");
    expect(dialog).toHaveTextContent("oauth:example-mail/1");
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Remove service" }),
    );
    await expand("Example Calendar");
    await editClient();
    const field = await screen.findByLabelText("Client ID");
    fireEvent.change(field, { target: { value: "unsaved" } });
    removal.resolve({ revocationFailed: false });
    await waitFor(() => {
      expect(mocks.list).toHaveBeenCalledTimes(2);
    });
    expect(await screen.findByLabelText("Client ID")).toHaveValue("unsaved");
  });

  it("keeps the disconnect outcome after the account disappears", async () => {
    listOnce([ready], [{ ...ready, accounts: [] }]);
    mocks.disconnectAccount.mockResolvedValue({ revocationFailed: true });
    render(<Page />, { wrapper });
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
    render(<Page />, { wrapper });

    await reviewService();
    fireEvent.click(await screen.findByRole("button", { name: "Approve" }));

    expect(await screen.findByText("Change approved.")).toHaveFocus();
  });

  it("validates an empty client ID and keeps the typed secret", async () => {
    render(<Page />, { wrapper });
    await editClient();

    const clientId = await screen.findByLabelText("Client ID");
    const secret = screen.getByLabelText("Client secret");
    fireEvent.change(clientId, { target: { value: "  " } });
    fireEvent.change(secret, { target: { value: "keep-me" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    expect(clientId).toHaveAttribute("aria-invalid", "true");
    expect(clientId).toHaveAccessibleDescription("Enter the client ID.");
    expect(clientId).toHaveFocus();
    expect(secret).toHaveValue("keep-me");
    expect(mocks.setClient).not.toHaveBeenCalled();
  });

  it("reports a concurrent client change without clearing the secret", async () => {
    mocks.setClient.mockRejectedValue(defined("OAUTH_CHANGED"));
    render(<Page />, { wrapper });
    await editClient();

    const secret = await screen.findByLabelText("Client secret");
    fireEvent.change(secret, { target: { value: "keep-me" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(mocks.setClient).not.toHaveBeenCalled();
    const confirm = await screen.findByRole("alertdialog");
    expect(confirm).toHaveTextContent("cannot be restored");
    fireEvent.click(
      within(confirm).getByRole("button", { name: "Replace client secret" }),
    );

    expect(
      await screen.findByText(/changed while you were editing it/),
    ).toHaveFocus();
    expect(secret).toHaveValue("keep-me");
  });

  it("asks for confirmation before changing the client ID of linked accounts", async () => {
    listOnce([ready]);
    render(<Page />, { wrapper });
    await expand();
    await editClient();

    fireEvent.change(await screen.findByLabelText("Client ID"), {
      target: { value: "other-client" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    const dialog = await screen.findByRole("alertdialog", {
      name: "Change the client ID of Example Mail?",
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
    render(<Page />, { wrapper });

    const proposal = await reviewService();
    expect(proposal.textContent).toMatch(
      /disconnects the linked account\. It must reconnect/,
    );
    expect(proposal.textContent).toMatch(
      /sends the saved client secret to tokens\.example\.net/,
    );
  });

  it.each([null, { ...configuration, clientAuth: "none" as const }])(
    "shows the service key, accounts and first client credential destinations (%#)",
    async (activeConfiguration) => {
      listOnce([
        {
          ...ready,
          activeConfiguration,
          pendingConfiguration: {
            ...configuration,
            revocationEndpoint: "https://revoke.example/revoke",
          },
        },
      ]);
      render(<Page />, { wrapper });
      const proposal = await reviewService();
      expect(proposal).toHaveTextContent("Service key: example-mail");
      expect(proposal).toHaveTextContent("Ada oauth:example-mail/1");
      expect(proposal).toHaveTextContent(
        "sends the saved client secret to identity.example, revoke.example",
      );
    },
  );
  it("warns before entering a client secret for an unapproved service", async () => {
    listOnce([{ ...integration, activeConfiguration: null }]);
    render(<Page />, { wrapper });
    await editClient();
    expect(
      await screen.findByText(/If approved, the service will receive it at/),
    ).toHaveTextContent("https://identity.example/revoke");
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
    render(<Page />, { wrapper });

    const proposal = await reviewService();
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
    render(<Page />, { wrapper });
    await expand();

    if (!screen.queryByRole("dialog")) await expand();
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
    render(<Page />, { wrapper });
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
    render(<Page />, { wrapper });
    await expand();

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
    render(<Page />, { wrapper });

    expect(
      await screen.findByText(/Open this page in a browser to connect/),
    ).toBeVisible();
    if (!screen.queryByRole("dialog")) await expand();
    const ada = await screen.findByRole("article", { name: "Ada" });
    expect(
      within(ada).queryByRole("button", { name: "Reconnect account" }),
    ).toBeNull();
    expect(
      screen.queryByRole("button", { name: "Connect account" }),
    ).toBeNull();
  });

  it("disables reveal access from service details and shows the outcome", async () => {
    const revealing = {
      ...ready,
      activeConfiguration: { ...configuration, allowReveal: true },
    };
    listOnce([revealing], [revealing]);
    mocks.disableReveal.mockResolvedValue({});
    render(<Page />, { wrapper });

    await expand();
    fireEvent.click(
      await screen.findByRole("button", {
        name: "Stop commands from reading it",
      }),
    );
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
    render(<Page />, { wrapper });

    await openMenu("Example Mail");
    expect(
      await screen.findByRole("menuitem", { name: "Remove service" }),
    ).toBeVisible();
    expect(
      screen.queryByRole("menuitem", { name: "Disable reveal access" }),
    ).toBeNull();
  });

  it("clears the saved client secret from the button next to the field", async () => {
    render(<Page />, { wrapper });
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
    render(<Page />, { wrapper });
    await expand();

    fireEvent.click(
      await screen.findByRole("button", { name: "Copy redirect URI" }),
    );

    expect(await screen.findByText(/copy it manually/)).toBeVisible();
  });

  it("keeps the disabled Connect button focusable and describes the reason", async () => {
    listOnce([{ ...integration, activeConfiguration: null }]);
    render(<Page />, { wrapper });

    await expand();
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
    render(<Page />, { wrapper });

    const title = await screen.findByRole("button", { name: "Example Mail" });
    expect(screen.getByText("Ada")).toBeVisible();
    expect(screen.queryByText("Accounts (1)")).toBeNull();
    fireEvent.click(title);
    expect(screen.getByText("Accounts (1)")).toBeVisible();
    expect(screen.queryByLabelText("Client ID")).toBeNull();
  });

  it.each([
    [{ ...integration, activeConfiguration: null }, "Needs approval"],
    [
      {
        ...ready,
        accounts: [
          {
            ...account,
            missingScopes: [],
            lastError: "client_rejected" as const,
          },
        ],
      },
      "One account needs attention",
    ],
    [{ ...ready, clientId: null }, "Needs client ID"],
    [{ ...ready, clientSecretSet: false }, "Needs client secret"],
    [
      { ...ready, accounts: [{ ...account, status: "reconnect" as const }] },
      "One account needs attention",
    ],
    [
      { ...ready, accounts: [{ ...account, needsName: true }] },
      "One account needs attention",
    ],
  ])("opens an integration that needs action (%#)", async (item, status) => {
    listOnce([item]);
    render(<Page />, { wrapper });

    expect(await screen.findByText(status)).toBeVisible();
    await expand();
    expect(screen.getByRole("dialog")).toBeVisible();
  });

  it("can open the client form while the client is incomplete", async () => {
    listOnce([{ ...ready, clientId: null }]);
    render(<Page />, { wrapper });

    await editClient();
    expect(await screen.findByLabelText("Client ID")).toBeVisible();
    expect(screen.queryByRole("button", { name: "Edit client" })).toBeNull();
  });

  it("announces and focuses a newly connected account", async () => {
    const onConnectedShown = vi.fn();
    const scrollIntoView = vi.fn();
    Element.prototype.scrollIntoView = scrollIntoView;
    listOnce([ready]);
    render(
      <OAuthSection
        onReview={vi.fn()}
        connectedIntegrationId="integration-1"
        onConnectedShown={onConnectedShown}
      />,
      { wrapper },
    );

    const feedback = await screen.findByText("Account connected.");
    await waitFor(() => {
      expect(feedback).toHaveFocus();
    });
    expect(screen.getByRole("dialog")).toBeVisible();
    expect(onConnectedShown).toHaveBeenCalledTimes(1);
    Reflect.deleteProperty(Element.prototype, "scrollIntoView");
  });
});
