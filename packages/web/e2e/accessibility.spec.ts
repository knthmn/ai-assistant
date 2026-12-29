import test from "@playwright/test";

import { scanForA11yViolations, summarizeViolations } from "./helpers/a11y";
import { signedOut } from "./helpers/passkey";
import { waitForHydration } from "./helpers/waitForHydration";

const expect = test.expect;

function checkRoutes(routes: { name: string; path: string }[]) {
  for (const route of routes) {
    test(`${route.name} page has no WCAG AA violations`, async ({ page }) => {
      await page.goto(route.path);
      await waitForHydration(page);
      const violations = await scanForA11yViolations(page);
      expect(summarizeViolations(violations)).toEqual([]);
    });
  }
}

test.describe("Accessibility", () => {
  checkRoutes([
    { name: "home", path: "/" },
    { name: "general settings", path: "/settings/general" },
    { name: "model settings", path: "/settings/models" },
    { name: "account and secrets settings", path: "/settings/accounts" },
    { name: "trigger settings", path: "/settings/triggers" },
    { name: "instructions", path: "/behavior/instructions" },
    { name: "notes", path: "/behavior/notes" },
    { name: "skills", path: "/behavior/skills" },
    { name: "browser", path: "/?browser=true" },
    { name: "monitoring overview", path: "/monitoring/overview" },
    { name: "activity", path: "/monitoring/activity" },
  ]);
});

test.describe("Accessibility on a narrow screen", () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test("open menu has no WCAG AA violations", async ({ page }) => {
    await page.goto("/");
    await waitForHydration(page);
    await page.getByRole("button", { name: "Open menu" }).click();
    await expect(page.getByRole("dialog")).toBeVisible();
    const violations = await scanForA11yViolations(page);
    expect(summarizeViolations(violations)).toEqual([]);
  });
});

test.describe("Accessibility when signed out", () => {
  test.use({ storageState: signedOut });

  checkRoutes([
    { name: "sign-in", path: "/login" },
    { name: "setup", path: "/setup" },
  ]);
});
