import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";

import test, { type Page } from "@playwright/test";
import { v7 } from "uuid";

import { getPaths } from "../src/server/paths.ts";
import { scanForA11yViolations, summarizeViolations } from "./helpers/a11y";
import { waitForHydration } from "./helpers/waitForHydration";
import { DATA_DIR_FILE } from "./serverEnv.ts";

const expect = test.expect;

function seedThread(rows: { text: string; editedAt: number | null }[]) {
  const dataDir = readFileSync(DATA_DIR_FILE, "utf8");
  const database = new DatabaseSync(getPaths(dataDir).appDatabaseFile);
  try {
    const threadId = v7();
    database
      .prepare(
        "insert into chat_thread (id, title, created_at) values (?, ?, ?)",
      )
      .run(threadId, `Edit ${randomUUID().slice(0, 8)}`, Date.now());
    const insert = database.prepare(
      "insert into message (id, author, level, text, thread_id, created_at, edited_at) values (?, 'assistant', 'normal', ?, ?, ?, ?)",
    );
    const now = Date.now();
    const ids = rows.map((row, index) => {
      const id = v7();
      insert.run(
        id,
        row.text,
        threadId,
        now - (rows.length - index) * 60_000,
        row.editedAt,
      );
      return id;
    });
    database
      .prepare("update chat_thread set read_up_to_id = ? where id = ?")
      .run(ids.at(-1) ?? null, threadId);
    return { threadId, ids };
  } finally {
    database.close();
  }
}

function article(page: Page, text: string) {
  return page
    .getByRole("region", { name: "Thread messages" })
    .getByRole("article")
    .filter({ has: page.getByText(text, { exact: true }) });
}

test.describe("Agent message edit", () => {
  test("shows the edited tag with the edit time", async ({ page }) => {
    const tag = randomUUID().slice(0, 8);
    const editedAt = Date.now() - 30_000;
    const { threadId } = seedThread([
      { text: `Plain ${tag}`, editedAt: null },
      { text: `Fixed ${tag}`, editedAt },
    ]);
    await page.goto(`/threads/${threadId}`);
    await waitForHydration(page);

    const edited = article(page, `Fixed ${tag}`);
    const label = edited.getByText(/^Edited/);
    await expect(label).toBeVisible();
    await expect(
      article(page, `Plain ${tag}`).getByText(/^Edited/),
    ).toHaveCount(0);
    await expect(
      edited.locator(`time[datetime="${new Date(editedAt).toISOString()}"]`),
    ).toHaveCount(1);

    await label.hover();
    const tooltip = page.locator("[data-slot=tooltip-content]");
    await expect(tooltip).toContainText("Edited");
    await expect(
      tooltip.locator(`time[datetime="${new Date(editedAt).toISOString()}"]`),
    ).toHaveCount(1);
    expect(summarizeViolations(await scanForA11yViolations(page))).toEqual([]);

    await page.mouse.move(0, 0);
    await expect(tooltip).toHaveCount(0);
    const more = edited.getByRole("button", { name: "More actions" });
    await more.focus();
    await page.keyboard.press("Enter");
    await page.getByRole("menuitem", { name: "Info" }).click();
    const dialog = page.getByRole("dialog", { name: "Message info" });
    await expect(dialog.getByText("Edited", { exact: true })).toBeVisible();
  });
});
