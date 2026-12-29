import { ORPCError } from "@orpc/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import { StrictMode, type ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { ComponentTestingProvider } from "@/components/testUtils";

import { OAuthCallbackPage } from "./oauth.callback";

const mocks = vi.hoisted(() => ({
  authStatus: vi.fn(),
  completeConnect: vi.fn(),
  navigate: vi.fn(),
}));

vi.mock("@/lib/orpc", () => ({
  client: {
    auth: { status: mocks.authStatus },
    oauth: { completeConnect: mocks.completeConnect },
  },
  orpc: { auth: { status: { queryKey: () => ["auth", "status"] } } },
}));

vi.mock("@tanstack/react-router", () => ({
  createFileRoute: () => (options: unknown) => options,
  Link: ({ children, to }: { children: ReactNode; to: string }) => (
    <a href={to}>{children}</a>
  ),
  useNavigate: () => mocks.navigate,
}));

let queryClient: QueryClient;

function wrapper({ children }: { children: ReactNode }) {
  return (
    <ComponentTestingProvider>
      <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
    </ComponentTestingProvider>
  );
}

describe("OAuthCallbackPage", () => {
  beforeEach(() => {
    for (const mock of Object.values(mocks)) mock.mockReset();
    queryClient = new QueryClient({
      defaultOptions: {
        queries: { retry: false },
        mutations: { retry: false },
      },
    });
    window.history.replaceState(
      null,
      "",
      "/oauth/callback?code=sensitive-code&state=sensitive-state",
    );
  });

  it("scrubs callback values, completes once, refreshes auth, and returns to Settings", async () => {
    mocks.authStatus.mockResolvedValue({ signedIn: true });
    mocks.completeConnect.mockResolvedValue({
      integrationId: "integration-1",
      accountId: "account-1",
      needsName: false,
    });
    mocks.navigate.mockResolvedValue(undefined);

    render(
      <StrictMode>
        <OAuthCallbackPage />
      </StrictMode>,
      { wrapper },
    );

    expect(window.location.href).not.toContain("sensitive-code");
    expect(window.location.href).not.toContain("sensitive-state");
    await waitFor(() => {
      expect(mocks.completeConnect).toHaveBeenCalledTimes(1);
    });
    expect(mocks.completeConnect).toHaveBeenCalledWith({
      code: "sensitive-code",
      state: "sensitive-state",
    });
    expect(mocks.authStatus).toHaveBeenCalledTimes(2);
    expect(mocks.navigate).toHaveBeenCalledWith({
      to: "/settings/accounts",
      search: { oauth: "connected" },
      hash: "oauth-integration-1",
    });
  });

  it("does not submit callback data when the fresh auth check is signed out", async () => {
    mocks.authStatus.mockResolvedValue({ signedIn: false });

    render(<OAuthCallbackPage />, { wrapper });

    expect(
      await screen.findByText(/Your session ended\. Sign in/),
    ).toBeVisible();
    expect(mocks.completeConnect).not.toHaveBeenCalled();
    expect(screen.getByRole("link", { name: "Sign in" })).toBeVisible();
  });

  it("shows a generic actionable error without upstream details", async () => {
    mocks.authStatus.mockResolvedValue({ signedIn: true });
    mocks.completeConnect.mockRejectedValue(
      new Error("upstream body contains private-provider-detail"),
    );

    render(<OAuthCallbackPage />, { wrapper });

    expect(
      await screen.findByText(/The account could not be connected/),
    ).toBeVisible();
    expect(screen.queryByText(/private-provider-detail/)).toBeNull();
  });

  it.each([
    [
      "OAUTH_IDENTITY_MISMATCH",
      /use Connect account in Settings to add a different identity/,
    ],
    ["OAUTH_SECRET_EXPIRED", /The client secret expired/],
    ["OAUTH_ADMIN_REQUIRED", /Ask your Microsoft administrator/],
    ["OAUTH_FLOW_INVALID", /expired or was already used/],
    ["OAUTH_UPSTREAM", /The service did not complete the connection/],
  ])("maps %s to a specific message", async (code, message) => {
    mocks.authStatus.mockResolvedValue({ signedIn: true });
    mocks.completeConnect.mockRejectedValue(
      new ORPCError(code, { defined: true, data: { message: "private" } }),
    );

    render(<OAuthCallbackPage />, { wrapper });

    expect(await screen.findByText(message)).toBeVisible();
    expect(
      screen.getByRole("link", { name: "Return to Settings" }),
    ).toBeVisible();
  });

  it("identifies admin approval without forwarding the Microsoft error description", async () => {
    window.history.replaceState(
      null,
      "",
      "/oauth/callback?error=access_denied&state=state&error_description=AADSTS90094%3Aprivate",
    );
    mocks.authStatus.mockResolvedValue({ signedIn: true });
    mocks.completeConnect.mockRejectedValue(
      new ORPCError("OAUTH_ADMIN_REQUIRED", { defined: true }),
    );
    render(<OAuthCallbackPage />, { wrapper });
    expect(
      await screen.findByText(/Ask your Microsoft administrator/),
    ).toBeVisible();
    expect(mocks.completeConnect).toHaveBeenCalledWith({
      error: "admin_consent_required",
      state: "state",
    });
    expect(window.location.href).not.toContain("private");
  });
  it("reports a provider denial even when the flow is no longer valid", async () => {
    window.history.replaceState(
      null,
      "",
      "/oauth/callback?error=access_denied&state=state",
    );
    mocks.authStatus.mockResolvedValue({ signedIn: true });
    mocks.completeConnect.mockRejectedValue(
      new ORPCError("OAUTH_FLOW_INVALID", { defined: true }),
    );

    render(<OAuthCallbackPage />, { wrapper });

    expect(
      await screen.findByText(/The service did not authorize the account/),
    ).toBeVisible();
  });
});
