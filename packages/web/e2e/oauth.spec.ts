import { once } from "node:events";
import { createServer } from "node:http";

import test from "@playwright/test";

import { scanForA11yViolations, summarizeViolations } from "./helpers/a11y";
import { seedOAuth } from "./helpers/oauthSeed";
import { waitForHydration } from "./helpers/waitForHydration";
import { SERVER_URL } from "./serverEnv";

const expect = test.expect;

async function settings(page: Parameters<typeof waitForHydration>[0]) {
  await page.goto("/settings/accounts");
  await waitForHydration(page);
}

test.describe("OAuth settings", () => {
  test("approves a pending configuration, saves credentials without reading back the secret, and scans accessibility", async ({
    page,
  }) => {
    const { description } = seedOAuth({ pending: true });
    await settings(page);
    const open = page.getByRole("button", { name: description, exact: true });
    const item = page.getByRole("dialog", { name: description, exact: true });
    await open.click();
    const connect = item.getByRole("button", { name: "Connect account" });
    await expect(connect).toBeDisabled();
    await expect(connect).toHaveAccessibleDescription(
      "Approve the configuration before connecting an account.",
    );
    await item.getByRole("button", { name: "Close" }).click();
    await page.getByRole("button", { name: `Review ${description}:` }).click();
    const proposal = page.getByRole("dialog");
    await expect(
      proposal.getByText("https://consent.example.com/authorize"),
    ).toBeVisible();
    expect(summarizeViolations(await scanForA11yViolations(page))).toEqual([]);
    await proposal.getByRole("button", { name: "Approve" }).click();
    await expect(page.getByText("Change approved.")).toBeFocused();
    await open.click();
    await expect(
      item.getByText("Save the client ID before connecting an account."),
    ).toBeVisible();
    await item.getByRole("button", { name: "Edit client" }).click();
    await page.getByLabel("Client ID").fill(" ");
    await page
      .getByLabel("Client secret", { exact: true })
      .fill("e2e-private-client-secret");
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await expect(page.getByLabel("Client ID")).toBeFocused();
    await expect(page.getByLabel("Client ID")).toHaveAccessibleDescription(
      "Enter the client ID.",
    );
    await expect(page.getByLabel("Client secret", { exact: true })).toHaveValue(
      "e2e-private-client-secret",
    );
    await page.getByLabel("Client ID").fill("browser-client");
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await expect(item.getByText("Client settings saved.")).toBeFocused();
    await expect(
      item.getByRole("button", { name: "Connect account" }),
    ).toBeEnabled();
    await expect(item.getByText("browser-client")).toBeVisible();
    await item.getByRole("button", { name: "Asks for 2 permissions" }).click();
    await expect(
      item
        .getByRole("list", { name: "Requested scopes" })
        .getByRole("listitem"),
    ).toHaveText(["read", "write"]);
    await item.getByRole("button", { name: "Edit client" }).click();
    await expect(page.getByLabel("Client secret", { exact: true })).toHaveValue(
      "",
    );
    await page.reload();
    await waitForHydration(page);
    await expect(page.getByLabel("Client ID")).toHaveCount(0);
    await open.click();
    await item.getByRole("button", { name: "Edit client" }).click();
    await expect(
      page.getByText("A client secret is saved. Leave this blank to keep it."),
    ).toBeVisible();
    await expect(page.getByLabel("Client secret", { exact: true })).toHaveValue(
      "",
    );
    expect(await page.content()).not.toContain("e2e-private-client-secret");
    const response = await page.request.post("/api/rpc/oauth/list", {
      headers: { "x-csrf-token": "orpc" },
      data: { json: null, meta: [] },
    });
    expect(response.status()).toBe(200);
    expect(await response.text()).not.toContain("e2e-private-client-secret");
  });

  test("shows separate account grants, missing scopes and stable references after rename and disconnect", async ({
    page,
  }) => {
    const { key, description } = seedOAuth({
      accounts: [
        { name: "Ada", granted: ["read"] },
        { name: "Grace", granted: ["write"] },
      ],
    });
    await settings(page);
    await page.getByRole("button", { name: description, exact: true }).click();
    const integration = page.getByRole("dialog", {
      name: description,
      exact: true,
    });
    const ada = integration.getByRole("article", { name: "Ada" });
    const grace = integration.getByRole("article", { name: "Grace" });
    await expect(ada).toContainText(`oauth:${key}/1`);
    await ada.getByRole("button", { name: "Granted scopes (1)" }).click();
    await expect(ada.getByRole("list", { name: "Granted scopes" })).toHaveText(
      "read",
    );
    await expect(
      ada.getByRole("list", { name: "Missing requested scopes" }),
    ).toHaveText("write");
    await expect(grace).toContainText(`oauth:${key}/2`);
    await expect(grace).toContainText("Reconnect required");
    await ada.getByRole("button", { name: "Actions for Ada" }).click();
    await page.getByRole("menuitem", { name: "Rename account" }).click();
    await expect(ada.getByLabel("Account name")).toBeFocused();
    await ada.getByLabel("Account name").fill("Ada renamed");
    await ada.getByRole("button", { name: "Save account name" }).click();
    const renamed = integration.getByRole("article", { name: "Ada renamed" });
    await expect(renamed.getByText("Account renamed.")).toBeFocused();
    await expect(renamed).toContainText(`oauth:${key}/1`);
    const renamedMenu = renamed.getByRole("button", {
      name: "Actions for Ada renamed",
    });
    const disconnect = page.getByRole("menuitem", {
      name: "Disconnect account",
    });
    await renamedMenu.click();
    await disconnect.click();
    const dialog = page.getByRole("alertdialog", {
      name: "Disconnect Ada renamed?",
    });
    await expect(dialog).toContainText("other links");
    await dialog.getByRole("button", { name: "Cancel" }).click();
    await expect(renamed).toBeVisible();
    await expect(renamedMenu).toBeFocused();
    await renamedMenu.click();
    await disconnect.click();
    await dialog.getByRole("button", { name: "Disconnect account" }).click();
    await expect(
      integration.getByRole("article", { name: "Ada renamed" }),
    ).toHaveCount(0);
    await expect(integration.getByText("Account disconnected.")).toBeFocused();
    await expect(grace).toContainText(`oauth:${key}/2`);
    await expect(
      grace.getByRole("button", { name: "Reconnect account" }),
    ).toHaveAccessibleDescription(/sign in with the same account at the/);
  });

  test("warns about wildcard hosts and reveal, and confirms removal", async ({
    page,
  }) => {
    const { description } = seedOAuth({
      pending: true,
      wildcard: true,
      reveal: true,
    });
    await settings(page);
    const open = page.getByRole("button", { name: description, exact: true });
    const item = page.getByRole("dialog", { name: description, exact: true });
    await page.getByRole("button", { name: `Review ${description}:` }).click();
    const proposal = page.getByRole("dialog");
    await expect(proposal.getByText("*.example.com")).toBeVisible();
    await expect(proposal.getByRole("note")).toHaveCount(1);
    await expect(proposal).toContainText(
      "A wildcard also matches subdomains that others may control.",
    );
    await expect(proposal).toContainText(
      "Commands on the assistant’s machine can read the access token and send it anywhere.",
    );
    await proposal.getByRole("button", { name: "Approve" }).click();
    await expect(page.getByText("Change approved.")).toBeFocused();
    await open.click();
    await expect(
      item.getByText(
        "A wildcard also matches subdomains that others may control.",
      ),
    ).toBeVisible();
    await expect(
      item.getByText(
        "Commands on the assistant’s machine can read the access token and send it anywhere.",
      ),
    ).toBeVisible();
    const menu = page.getByRole("button", {
      name: `Actions for ${description}`,
    });
    const remove = page.getByRole("menuitem", {
      name: "Remove service",
    });
    await item
      .getByRole("button", { name: "Stop commands from reading it" })
      .click();
    await expect(item.getByText("Reveal access disabled.")).toBeFocused();
    await expect(
      item.getByRole("button", { name: "Stop commands from reading it" }),
    ).toHaveCount(0);
    await item.getByRole("button", { name: "Close" }).click();
    await menu.click();
    await remove.click();
    const dialog = page.getByRole("alertdialog", {
      name: `Remove ${description}?`,
    });
    await expect(dialog).toContainText("other links");
    await dialog.getByRole("button", { name: "Cancel" }).click();
    await expect(open).toBeVisible();
    await expect(menu).toBeFocused();
    await menu.click();
    await remove.click();
    await dialog.getByRole("button", { name: "Remove service" }).click();
    await expect(open).toHaveCount(0);
    await expect(
      page
        .getByRole("status")
        .filter({ hasText: "OAuth integration removed." }),
    ).toBeFocused();
  });

  test("rejects mutations without CSRF and rejects malformed callback state", async ({
    request,
    page,
  }) => {
    const { id } = seedOAuth({ pending: true });
    const response = await request.post("/api/rpc/oauth/approve", {
      data: { json: { id, revision: 1 }, meta: [] },
    });
    expect(response.status()).toBe(403);
    await page.goto("/oauth/callback?state=wrong-state&error=access_denied");
    await expect(page.getByRole("status")).toContainText(
      "The service did not authorize the account.",
    );
    await expect(page).toHaveURL("/oauth/callback");
    await page.goto("/oauth/callback?code=private-code");
    await expect(page.getByRole("status")).toContainText(
      "This callback is incomplete or malformed.",
    );
    await expect(page).toHaveURL("/oauth/callback");
  });

  test("returns from a cross-site provider with a valid state and reports access_denied, not a lost session", async ({
    page,
  }) => {
    const { description } = seedOAuth();
    await settings(page);
    await page.getByRole("button", { name: description, exact: true }).click();
    const integration = page.getByRole("dialog", {
      name: description,
      exact: true,
    });
    await integration.getByRole("button", { name: "Edit client" }).click();
    await page.getByLabel("Client ID").fill("cross-site-client");
    await page
      .getByLabel("Client secret", { exact: true })
      .fill("cross-site-secret");
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await expect(
      integration.getByRole("button", { name: "Connect account" }),
    ).toBeEnabled();

    const provider = createServer((request, response) => {
      const url = new URL(request.url ?? "/", "http://127.0.0.1");
      if (url.pathname !== "/authorize" || !url.searchParams.has("state")) {
        response.writeHead(400).end();
        return;
      }
      const callback = new URL(
        url.searchParams.get("redirect_uri") ?? "",
        SERVER_URL,
      );
      callback.searchParams.set("state", url.searchParams.get("state") ?? "");
      callback.searchParams.set("error", "access_denied");
      response.writeHead(302, { Location: callback.href }).end();
    });
    provider.listen(0, "127.0.0.1");
    await once(provider, "listening");
    try {
      const address = provider.address();
      if (address === null || typeof address === "string")
        throw new Error("Missing provider port");
      const providerUrl = `http://127.0.0.1:${address.port}`;
      await page.route(
        "https://consent.example.com/authorize**",
        async (route) => {
          const requested = new URL(route.request().url());
          await route.fulfill({
            status: 302,
            headers: {
              location: `${providerUrl}/authorize${requested.search}`,
            },
            body: "",
          });
        },
      );
      const completion = page.waitForResponse((response) =>
        response.url().includes("/api/rpc/oauth/completeConnect"),
      );
      const callback = page.waitForResponse(
        (response) =>
          response.url().includes("/oauth/callback") &&
          response.request().isNavigationRequest(),
      );
      await integration
        .getByRole("button", { name: "Connect account" })
        .click();
      const [completed, landing] = await Promise.all([completion, callback]);
      expect(completed.status()).not.toBe(401);
      expect(completed.status()).toBe(400);
      expect(landing.headers()["cache-control"]).toContain("no-store");
      expect(landing.headers()["referrer-policy"]).toBe("no-referrer");
      await expect(page.getByRole("status")).toContainText(
        "The service did not authorize the account.",
      );
      await expect(page).toHaveURL("/oauth/callback");
    } finally {
      await new Promise<void>((resolve, reject) =>
        provider.close((error) => {
          if (error) reject(error);
          else resolve();
        }),
      );
    }
  });
});
