import { request as httpRequest } from "node:http";

import test, { type APIRequestContext } from "@playwright/test";

import { openNavigation } from "./helpers/navigation";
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

test.describe("Browser page", () => {
  test("says the browser is not running while the agent does not use it", async ({
    page,
  }) => {
    await page.goto("/");
    await waitForHydration(page);
    await openNavigation(page);
    await page.getByRole("link", { name: "Browser" }).click();

    await expect(page).toHaveURL("/browser");
    await expect(page).toHaveTitle("Browser · AI Assistant");
    await expect(
      page.getByRole("heading", { name: "Browser", level: 1 }),
    ).toBeFocused();
    await expect(
      page.getByText("The browser is not running.", { exact: false }),
    ).toBeVisible();
    await expect(page.locator("iframe")).toHaveCount(0);
  });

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
