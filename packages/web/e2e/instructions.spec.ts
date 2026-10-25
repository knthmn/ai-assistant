import { randomBytes } from "node:crypto";
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";

import test from "@playwright/test";

import { getPaths } from "../src/server/paths.ts";
import { scanForA11yViolations, summarizeViolations } from "./helpers/a11y";
import { waitForHydration } from "./helpers/waitForHydration";
import { DATA_DIR_FILE } from "./serverEnv.ts";

const expect = test.expect;

const instructionsFile = () =>
  getPaths(readFileSync(DATA_DIR_FILE, "utf8")).instructionsFile;

test.describe("Instructions", () => {
  test.describe.configure({ mode: "serial" });
  let original: string | undefined;

  test.beforeEach(() => {
    const file = instructionsFile();
    original = existsSync(file) ? readFileSync(file, "utf8") : undefined;
  });

  test.afterEach(() => {
    const file = instructionsFile();
    if (original === undefined) rmSync(file, { force: true });
    else writeFileSync(file, original, { mode: 0o600 });
  });

  test("saves instructions without WCAG AA violations", async ({ page }) => {
    const text = `Reply in German. ${randomBytes(4).toString("hex")}`;

    await page.goto("/behavior");
    await waitForHydration(page);
    await expect(page).toHaveURL("/behavior/instructions");
    const field = page.getByLabel("Instructions for the assistant");
    await expect(field).toBeVisible();
    expect(summarizeViolations(await scanForA11yViolations(page))).toEqual([]);

    await field.fill(text);
    await page.getByRole("button", { name: "Save instructions" }).click();
    await expect(page.getByText("Instructions saved.")).toBeVisible();

    await page.reload();
    await waitForHydration(page);
    await expect(field).toHaveValue(text);
    expect(readFileSync(instructionsFile(), "utf8")).toBe(`${text}\n`);
  });

  test("asks before leaving with unsaved changes", async ({ page }) => {
    await page.goto("/behavior/instructions");
    await waitForHydration(page);
    const field = page.getByLabel("Instructions for the assistant");
    await field.fill(`Be brief. ${randomBytes(4).toString("hex")}`);
    const tabs = page.getByRole("navigation", { name: "Behavior sections" });

    await tabs.getByRole("link", { name: "Notes" }).click();
    const dialog = page.getByRole("alertdialog");
    await expect(
      dialog.getByText("Leave without saving the instructions?"),
    ).toBeVisible();
    await dialog.getByRole("button", { name: "Cancel" }).click();
    await expect(dialog).toHaveCount(0);
    await expect(page).toHaveURL("/behavior/instructions");
    await expect(field).toBeFocused();

    await tabs.getByRole("link", { name: "Notes" }).click();
    await dialog.getByRole("button", { name: "Leave without saving" }).click();
    await expect(page).toHaveURL("/behavior/notes");
  });
});
