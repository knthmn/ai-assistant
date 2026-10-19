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
  checkRoutes([{ name: "home", path: "/" }]);
});

test.describe("Accessibility when signed out", () => {
  test.use({ storageState: signedOut });

  checkRoutes([
    { name: "sign-in", path: "/login" },
    { name: "setup", path: "/setup" },
  ]);
});
