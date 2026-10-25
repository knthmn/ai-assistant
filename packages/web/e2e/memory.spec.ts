import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";

import test from "@playwright/test";
import { v7 } from "uuid";

import { getPaths } from "../src/server/paths.ts";
import { scanForA11yViolations, summarizeViolations } from "./helpers/a11y";
import { waitForHydration } from "./helpers/waitForHydration";
import { DATA_DIR_FILE } from "./serverEnv.ts";

const expect = test.expect;

function seedNote(content: string) {
  const dataDir = readFileSync(DATA_DIR_FILE, "utf8");
  const database = new DatabaseSync(getPaths(dataDir).appDatabaseFile);
  try {
    const now = Date.now();
    database
      .prepare(
        `insert into memory (id, content, pinned, created_at, updated_at)
         values (?, ?, 0, ?, ?)`,
      )
      .run(v7(), content, now, now);
  } finally {
    database.close();
  }
}

test.describe("Agent memory", () => {
  test("edits, pins and deletes a note without WCAG AA violations", async ({
    page,
  }) => {
    const marker = randomBytes(4).toString("hex");
    const content = `Likes green tea ${marker}`;
    const changed = `Likes black tea ${marker}`;
    seedNote(content);

    await page.goto("/memory/notes");
    await waitForHydration(page);
    const item = page.getByRole("article").filter({ hasText: marker });
    await expect(item.getByText(content)).toBeVisible();
    expect(summarizeViolations(await scanForA11yViolations(page))).toEqual([]);

    await page.getByRole("button", { name: `Actions for ${content}` }).click();
    await page.getByRole("menuitem", { name: "Edit note" }).click();
    await expect(item.getByLabel("Note", { exact: true })).toBeFocused();
    expect(summarizeViolations(await scanForA11yViolations(page))).toEqual([]);
    await item.getByLabel("Note", { exact: true }).fill(changed);
    await item
      .getByRole("checkbox", {
        name: "Pin this note so the assistant always has it",
      })
      .check();
    await item.getByRole("button", { name: "Save note" }).click();
    await expect(item.getByText("Note saved.")).toBeVisible();

    await page.reload();
    await waitForHydration(page);
    await expect(item.getByText(changed)).toBeVisible();
    await expect(item.getByText("Pinned", { exact: true })).toBeVisible();
    await expect(item.getByText(/^Updated /)).toBeVisible();

    await page.getByRole("button", { name: `Actions for ${changed}` }).click();
    await page.getByRole("menuitem", { name: "Delete note" }).click();
    const dialog = page.getByRole("alertdialog");
    await dialog.getByRole("button", { name: "Delete note" }).click();
    await expect(item).toHaveCount(0);
    await expect(
      page.getByRole("status").filter({ hasText: "Note deleted." }),
    ).toBeFocused();

    await page.reload();
    await waitForHydration(page);
    await expect(page.getByText(changed)).toHaveCount(0);
  });
});
