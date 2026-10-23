import test from "@playwright/test";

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
    await page.goto("/settings/general");
    await waitForHydration(page);

    await page.getByRole("button", { name: "Sign out" }).click();
    await expect(page).toHaveURL("/login");
    await page.getByRole("button", { name: "Sign in with passkey" }).click();

    await expect(page.getByRole("textbox", { name: "Message" })).toBeVisible();
    await expect(page).toHaveURL("/");
  });

  test("sends the page to sign-in when the session ends", async ({ page }) => {
    await addVirtualAuthenticator(page);
    await registerPasskey(page);
    const response = await page.request.post("/api/rpc/auth/signOut", {
      headers: { "x-csrf-token": "orpc" },
      data: { json: null, meta: [] },
    });
    expect(response.status()).toBe(200);

    await page.getByRole("textbox", { name: "Message" }).fill("Hello");
    await page.getByRole("button", { name: "Send" }).click();

    await expect(page).toHaveURL("/login?reason=expired");
    await expect(page.getByText("Your session ended.")).toBeVisible();
  });

  test("rejects a setup link that was used", async ({ page }) => {
    await addVirtualAuthenticator(page);
    const link = createSetupLink();
    await page.goto(link);
    await page.getByRole("button", { name: "Create passkey" }).click();
    await expect(page.getByRole("textbox", { name: "Message" })).toBeVisible();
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
