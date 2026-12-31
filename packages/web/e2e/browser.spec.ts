import { request as httpRequest } from "node:http";

import test, { type APIRequestContext } from "@playwright/test";

import { isPhone, openNavigation } from "./helpers/navigation";
import { signedOut } from "./helpers/passkey";
import { waitForHydration } from "./helpers/waitForHydration";
import { SERVER_URL } from "./serverEnv";

const expect = test.expect;

async function cookieHeader(request: APIRequestContext): Promise<string> {
  const { cookies } = await request.storageState();
  return cookies.map(({ name, value }) => `${name}=${value}`).join("; ");
}

function viewerUpgradeStatus(headers: Record<string, string>): Promise<number> {
  return new Promise((resolve, reject) => {
    const upgrade = httpRequest(`${SERVER_URL}/api/browser/viewer/websockify`, {
      headers: {
        connection: "Upgrade",
        upgrade: "websocket",
        "sec-websocket-version": "13",
        "sec-websocket-key": "dGhlIHNhbXBsZSBub25jZQ==",
        "sec-websocket-protocol": "binary",
        ...headers,
      },
    });
    upgrade.on("response", (response) => {
      response.resume();
      resolve(response.statusCode ?? 0);
    });
    upgrade.on("upgrade", (_response, socket) => {
      socket.destroy();
      resolve(101);
    });
    upgrade.on("error", reject);
    upgrade.end();
  });
}

test.describe("Browser panel", () => {
  test("opens from the menu and says the browser is not running", async ({
    page,
  }) => {
    await page.goto("/");
    await waitForHydration(page);
    await openNavigation(page);
    await page.getByRole("link", { name: "Browser" }).click();

    await expect(page).toHaveURL("/?browser=true");
    await expect(
      page.getByRole("heading", { name: "Browser", level: 2 }),
    ).toBeFocused();
    await expect(
      page.getByText("The browser is not running.", { exact: false }),
    ).toBeVisible();
    await expect(page.locator("iframe")).toHaveCount(0);
  });

  test("goes from Settings to the chat, and closing leads to main", async ({
    page,
  }) => {
    await page.goto("/settings/general");
    await waitForHydration(page);
    await openNavigation(page);
    await page.getByRole("link", { name: "Browser" }).click();
    await expect(page).toHaveURL("/?browser=true");

    await page
      .getByRole("button", {
        name: isPhone(page) ? "Main chat" : "Close browser",
        exact: true,
      })
      .click();
    await expect(page).toHaveURL("/");
    await expect(
      page.getByRole("heading", { name: "Main chat" }),
    ).toBeFocused();
    if (isPhone(page)) {
      await expect(
        page.getByRole("button", { name: "Open menu" }),
      ).toBeVisible();
    }
  });

  test("keeps the draft and closes with Back", async ({ page }) => {
    await page.goto("/");
    await waitForHydration(page);
    const composer = page.getByRole("textbox", { name: "Message" });
    await composer.fill("Before the browser");
    await openNavigation(page);
    await page.getByRole("link", { name: "Browser" }).click();
    await expect(page).toHaveURL("/?browser=true");

    await page.goBack();
    await expect(page).toHaveURL("/");
    await expect(composer).toHaveValue("Before the browser");
    await composer.fill("");
  });
});

test.describe("Browser beside the chat", () => {
  test.use({ viewport: { width: 1280, height: 800 } });

  test("stays open while the user switches threads", async ({ page }) => {
    await page.goto("/?browser=true");
    await waitForHydration(page);
    const navigation = page.getByRole("navigation", { name: "Main" });

    await navigation.getByRole("link", { name: "New thread" }).click();
    await expect(page).toHaveURL("/threads/new?browser=true");
    await expect(page).toHaveTitle("Browser · AI Assistant");
    await navigation.getByRole("link", { name: /^Main chat/ }).click();
    await expect(page).toHaveURL("/?browser=true");
  });

  test("stays open when the user closes a list opened before it", async ({
    page,
  }) => {
    await page.goto("/");
    await waitForHydration(page);
    await page.getByRole("button", { name: "Chat actions" }).click();
    await page.getByRole("menuitem", { name: "Media, links and docs" }).click();
    await expect(page).toHaveURL(/\/media/);
    await page.getByRole("link", { name: "Browser" }).click();
    await expect(page).toHaveURL(/browser=true/);

    await page
      .getByRole("link", {
        name: /^(Close media, links and docs|Back to chat)/,
      })
      .click();
    await expect(page).toHaveURL("/?browser=true");
    await expect(page.getByRole("region", { name: "Browser" })).toBeVisible();
  });

  test("closes the browser and keeps a later search open", async ({ page }) => {
    await page.goto("/");
    await waitForHydration(page);
    await page.getByRole("link", { name: "Browser" }).click();
    await expect(page).toHaveURL("/?browser=true");
    await page.getByRole("button", { name: "Search in Main chat" }).click();

    await page.getByRole("button", { name: "Close browser" }).click();
    await expect(page).toHaveURL("/");
    await expect(
      page.getByRole("searchbox", { name: "Search in Main chat" }),
    ).toBeVisible();
    await page.getByRole("button", { name: "Close search" }).click();
    await expect(
      page.getByRole("searchbox", { name: "Search in Main chat" }),
    ).toBeHidden();
    await expect(page).toHaveURL("/");
  });

  test("closes the search and keeps a later browser open", async ({ page }) => {
    await page.goto("/");
    await waitForHydration(page);
    await page.getByRole("button", { name: "Search in Main chat" }).click();
    await expect(
      page.getByRole("searchbox", { name: "Search in Main chat" }),
    ).toBeFocused();
    await page.getByRole("link", { name: "Browser" }).click();
    await expect(page).toHaveURL("/?browser=true");

    await page.getByRole("button", { name: "Close search" }).click();
    await expect(
      page.getByRole("searchbox", { name: "Search in Main chat" }),
    ).toBeHidden();
    await expect(page).toHaveURL("/?browser=true");
    await page.getByRole("button", { name: "Close browser" }).click();
    await expect(page).toHaveURL("/");
  });
});

test.describe("Browser viewer files", () => {
  test("gives viewer responses their own strict CSP", async ({ request }) => {
    const missing = await request.get("/api/browser/viewer/index.html");
    expect(missing.status()).toBe(404);
    const guard = await request.get("/api/browser/viewer/viewer-guard.js");
    expect(guard.status()).toBe(200);

    for (const response of [missing, guard]) {
      const directives = Object.fromEntries(
        (response.headers()["content-security-policy"] ?? "")
          .split(";")
          .map((directive) => directive.trim().split(/\s+/))
          .map(([name = "", ...values]) => [name, values.join(" ")]),
      );
      expect(directives).toEqual({
        "default-src": "'none'",
        "script-src": "'self' 'wasm-unsafe-eval'",
        "style-src": "'self' 'unsafe-inline'",
        "img-src": "'self' data: blob:",
        "font-src": "'self' data:",
        "media-src": "'self' data:",
        "connect-src": "'self' data:",
        "worker-src": "'self' blob:",
        "base-uri": "'none'",
        "form-action": "'none'",
        "frame-ancestors": "'self'",
      });
    }
  });
});

test.describe("Browser viewer socket", () => {
  test("refuses other origins and a stopped browser", async ({ request }) => {
    const cookie = await cookieHeader(request);

    expect(
      await viewerUpgradeStatus({ origin: "https://evil.example", cookie }),
    ).toBe(403);
    expect(await viewerUpgradeStatus({ origin: SERVER_URL, cookie })).toBe(503);
  });
});

test.describe("Browser page when signed out", () => {
  test.use({ storageState: signedOut });

  test("refuses the viewer files and socket", async ({ request }) => {
    const file = await request.get("/api/browser/viewer/index.html");
    expect(file.status()).toBe(401);
    expect(await viewerUpgradeStatus({ origin: SERVER_URL })).toBe(401);
  });
});
