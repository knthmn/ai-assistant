import test, { type Page } from "@playwright/test";

import { openNavigation } from "./helpers/navigation";
import {
  addVirtualAuthenticator,
  createSetupLink,
  registerPasskey,
  signedOut,
} from "./helpers/passkey";
import { waitForHydration } from "./helpers/waitForHydration";

const expect = test.expect;

test.describe("Authentication", () => {
  test.use({ storageState: signedOut });

  test("sends a signed-out visitor to the sign-in page", async ({ page }) => {
    await page.goto("/");

    await expect(page).toHaveURL("/login");
    await expect(
      page.getByRole("button", { name: "Sign in with passkey" }),
    ).toBeVisible();
  });

  test("rejects a procedure call without a session", async ({ request }) => {
    const response = await request.post("/api/rpc/chat/list", {
      headers: { "x-csrf-token": "orpc" },
      data: { json: {}, meta: [] },
    });

    expect(response.status()).toBe(401);
  });

  test("signs out and in again with the passkey", async ({ page }) => {
    await addVirtualAuthenticator(page);
    await registerPasskey(page);
    await page.getByRole("textbox", { name: "Message" }).fill("Private draft");
    await page.goto("/settings/general");
    await waitForHydration(page);

    await page.getByRole("button", { name: "Sign out" }).click();
    await expect(page).toHaveURL("/login");
    await page.getByRole("button", { name: "Sign in with passkey" }).click();

    await expect(page.getByRole("textbox", { name: "Message" })).toHaveValue(
      "",
    );
    await expect(page).toHaveURL("/");
  });

  test("signing out elsewhere closes a dirty editor and other protected pages", async ({
    page,
    context,
  }) => {
    await registerPasskeyOnSettledChat(page);
    await page.goto("/behavior/instructions");
    await waitForHydration(page);
    const field = page.getByLabel("Instructions for the assistant");
    await field.fill("Private unsaved instructions");
    const monitoring = await context.newPage();
    await monitoring.goto("/monitoring/activity");
    await waitForHydration(monitoring);
    const settings = await context.newPage();
    await settings.goto("/settings/general");
    await waitForHydration(settings);
    await settings.getByRole("button", { name: "Sign out" }).click();
    await expect(settings).toHaveURL("/login");
    await expect(page).toHaveURL("/login");
    await expect(field).toHaveCount(0);
    await expect(monitoring).toHaveURL("/login");
    await expect(
      monitoring.getByRole("heading", { name: "Monitoring" }),
    ).toHaveCount(0);
  });

  test("protects the editor on Back to sign-in but lets an expired session end", async ({
    page,
  }) => {
    await registerPasskeyOnSettledChat(page);
    await page.goto("about:blank");
    await page.context().clearCookies();
    await page.goto("/behavior/instructions");
    await page.getByRole("button", { name: "Sign in with passkey" }).click();
    const field = page.getByLabel("Instructions for the assistant");
    await field.fill("Unsaved instructions");
    await page.goBack();
    await page.getByRole("button", { name: "Keep editing" }).click();
    await expect(field).toHaveValue("Unsaved instructions");
    await endSession(page);
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await expect(page).toHaveURL(/\/login\?reason=expired/);
    await expect(field).toHaveCount(0);
  });

  test("sends the page to sign-in when the session ends", async ({ page }) => {
    await registerPasskeyOnSettledChat(page);
    await endSession(page);

    await page.getByRole("textbox", { name: "Message" }).fill("Hello");
    await page.getByRole("button", { name: "Send" }).click();

    await expect(page).toHaveURL("/login?reason=expired&redirect=%2F");
    await expect(page.getByText("Your session ended.")).toBeVisible();
  });

  test("keeps the draft when the session ends", async ({ page }) => {
    await registerPasskeyOnSettledChat(page);
    await page.getByRole("textbox", { name: "Message" }).fill("Kept draft");
    await endSession(page);

    await openNavigation(page);
    await page.getByRole("link", { name: "Settings", exact: true }).click();
    await expect(page).toHaveURL(/\/login\?reason=expired/);
    await page.getByRole("button", { name: "Sign in with passkey" }).click();
    await expect(page).toHaveURL("/settings/general");
    await openNavigation(page);
    await page.getByRole("link", { name: /^Main chat/ }).click();

    await expect(page.getByRole("textbox", { name: "Message" })).toHaveValue(
      "Kept draft",
    );
  });

  test("returns to the page after signing in again", async ({ page }) => {
    await registerPasskeyOnSettledChat(page);
    await endSession(page);

    await openNavigation(page);
    await page.getByRole("link", { name: "Settings", exact: true }).click();
    await expect(page).toHaveURL(
      "/login?reason=expired&redirect=%2Fsettings%2Fgeneral",
    );
    await page.getByRole("button", { name: "Sign in with passkey" }).click();

    await expect(page).toHaveURL("/settings/general");
    await expect(page.getByRole("button", { name: "Sign out" })).toBeVisible();
  });

  test("returns a signed-out visitor to the requested page", async ({
    page,
  }) => {
    await addVirtualAuthenticator(page);
    await registerPasskey(page);
    await page.goto("about:blank");
    await page.context().clearCookies();

    await page.goto("/settings/general");
    await expect(page).toHaveURL("/login?redirect=%2Fsettings%2Fgeneral");
    await page.getByRole("button", { name: "Sign in with passkey" }).click();

    await expect(page).toHaveURL("/settings/general");
    await expect(page.getByRole("button", { name: "Sign out" })).toBeVisible();
  });

  test("rejects a setup link that was used", async ({ page }) => {
    await addVirtualAuthenticator(page);
    const link = createSetupLink();
    await page.goto(link);
    await page.getByRole("button", { name: "Create passkey" }).click();
    await expect(page.getByRole("textbox", { name: "Message" })).toBeVisible();
    await page.goto("about:blank");
    await page.context().clearCookies();

    await page.goto(link);
    await page.getByRole("button", { name: "Create passkey" }).click();

    await expect(page.getByRole("alert")).toContainText(
      "expired or was already used",
    );
    await expect(page.getByRole("alert")).toBeFocused();
  });

  test("explains a setup link without a token", async ({ page }) => {
    await page.goto("/setup");

    await expect(page.getByText("This setup link is incomplete")).toBeVisible();
    await expect(
      page.getByRole("button", { name: "Create passkey" }),
    ).toHaveCount(0);
    await expect(page.getByRole("link", { name: "sign in" })).toHaveAttribute(
      "href",
      "/login",
    );
  });
});

async function registerPasskeyOnSettledChat(page: Page) {
  await addVirtualAuthenticator(page);
  const streamOpened = page.waitForResponse((response) =>
    response.url().endsWith("/api/rpc/chat/stream"),
  );
  const modelStatus = page.waitForResponse((response) =>
    response.url().endsWith("/api/rpc/models/status"),
  );
  await registerPasskey(page);
  await Promise.all([streamOpened, modelStatus]);
}

async function endSession(page: Page) {
  const response = await page.request.post("/api/rpc/auth/signOut", {
    headers: { "x-csrf-token": "orpc" },
    data: { json: null, meta: [] },
  });
  expect(response.status()).toBe(200);
}
