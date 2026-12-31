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

function openDatabase() {
  const dataDir = readFileSync(DATA_DIR_FILE, "utf8");
  return new DatabaseSync(getPaths(dataDir).appDatabaseFile, { timeout: 5000 });
}

function seedNote(content: string) {
  const database = openDatabase();
  try {
    const id = v7();
    const now = Date.now();
    database
      .prepare(
        `insert into memory (id, content, created_at, updated_at)
         values (?, ?, ?, ?)`,
      )
      .run(id, content, now, now);
    return id;
  } finally {
    database.close();
  }
}

test.describe("Behavior", () => {
  test("pages through similar notes without clipping the distinguishing text", async ({
    page,
  }) => {
    const marker = randomBytes(4).toString("hex");
    const common = `${marker} ${"WWWWWWWWWWWWWWW ".repeat(75)}`;
    const ids = Array.from({ length: 11 }, (_, i) =>
      seedNote(`${common}${String(i)}-ticket-1234567890123`),
    );
    try {
      await page.setViewportSize({ width: 390, height: 844 });
      await page.goto("/behavior/notes");
      await waitForHydration(page);
      await page.getByRole("searchbox").fill(marker);
      await expect(page.getByText("Page 1 of 2")).toBeVisible();
      const rows = page
        .getByRole("region", { name: "Notes" })
        .getByRole("listitem");
      const first = rows.filter({ hasText: "10-ticket" }).getByRole("button");
      await expect(first).toBeVisible();
      const visible = await first.evaluate((button) => {
        const label = button.firstElementChild;
        const text = label?.lastChild;
        if (!label || !text) return false;
        const range = document.createRange();
        const offset = text.textContent?.indexOf("10-ticket") ?? -1;
        if (offset < 0) return false;
        range.setStart(text, offset);
        range.setEnd(text, offset + 2);
        return (
          range.getBoundingClientRect().bottom <=
          label.getBoundingClientRect().bottom
        );
      });
      expect(visible).toBe(true);
      await page.getByRole("button", { name: "Next" }).click();
      await expect(rows).toHaveCount(1);
      await page.getByRole("button", { name: "Previous" }).click();
      await expect(rows).toHaveCount(10);
    } finally {
      const database = openDatabase();
      try {
        const remove = database.prepare("delete from memory where id=?");
        for (const id of ids) remove.run(id);
      } finally {
        database.close();
      }
    }
  });

  test("edits and deletes a note without WCAG AA violations", async ({
    page,
  }) => {
    const marker = randomBytes(4).toString("hex");
    const content = `Likes green tea ${marker}`;
    const changed = `Likes black tea ${marker}`;
    const id = seedNote(content);

    await page.goto("/behavior/notes");
    await waitForHydration(page);
    await page.getByRole("searchbox").fill(marker);
    const item = page.getByRole("button", { name: new RegExp(marker) });
    await expect(item).toContainText(content);
    expect(summarizeViolations(await scanForA11yViolations(page))).toEqual([]);
    await item.click();
    const dialog = page.getByRole("dialog");
    const note = dialog.getByLabel("Note", { exact: true });
    await expect(note).toHaveValue(content);
    expect(summarizeViolations(await scanForA11yViolations(page))).toEqual([]);
    await note.fill(changed);
    await page.route("**/memory/updateNote", (route) => route.abort(), {
      times: 1,
    });
    await dialog.getByRole("button", { name: "Save" }).click();
    await expect(dialog.getByText(/Could not save the note/)).toBeVisible();
    await expect(note).toHaveValue(changed);
    await dialog.getByRole("button", { name: "Try again" }).click();
    await expect(dialog).toHaveCount(0);
    await expect(item).toContainText(changed);
    await expect(item).toBeFocused();
    await page.reload();
    await waitForHydration(page);
    await page.getByRole("searchbox").fill(marker);
    await expect(item).toContainText(changed);
    await expect(item.getByText(/^Updated /)).toBeVisible();
    await item.click();
    await dialog.getByRole("button", { name: "Delete note" }).click();
    await page
      .getByRole("alertdialog")
      .getByRole("button", { name: "Delete note" })
      .click();
    await expect(item).toHaveCount(0);
    const database = openDatabase();
    try {
      expect(
        database.prepare("select id from memory where id=?").get(id),
      ).toBeUndefined();
    } finally {
      database.close();
    }
  });

  test("asks before discarding a note on Back", async ({ page }) => {
    const marker = randomBytes(4).toString("hex");
    seedNote(`Green tea ${marker}`);
    await page.goto("/behavior/instructions");
    await waitForHydration(page);
    await page.getByRole("link", { name: "Notes" }).click();
    await page.getByRole("searchbox").fill(marker);
    await page.getByRole("button", { name: new RegExp(marker) }).click();
    const dialog = page.getByRole("dialog");
    const note = dialog.getByLabel("Note", { exact: true });
    await note.fill("Black tea");
    await page.goBack();
    await dialog.getByRole("button", { name: "Keep editing" }).click();
    await expect(note).toHaveValue("Black tea");
    await expect(page).toHaveURL("/behavior/notes");
    await page.goBack();
    await dialog.getByRole("button", { name: "Discard" }).click();
    await expect(page).toHaveURL("/behavior/instructions");
    await expect(dialog).toHaveCount(0);
    await page.getByRole("link", { name: "Notes" }).click();
    await page.getByRole("searchbox").fill(marker);
    await page.getByRole("button", { name: new RegExp(marker) }).click();
    await expect(note).toHaveValue(`Green tea ${marker}`);
    await dialog.getByRole("button", { name: "Delete note" }).click();
    await page
      .getByRole("alertdialog")
      .getByRole("button", { name: "Delete note" })
      .click();
    await expect(
      page.getByRole("button", { name: new RegExp(marker) }),
    ).toHaveCount(0);
  });
});
