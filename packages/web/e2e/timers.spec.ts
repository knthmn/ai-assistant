import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";

import test from "@playwright/test";

import { getPaths } from "../src/server/paths.ts";
import { scanForA11yViolations, summarizeViolations } from "./helpers/a11y";
import { waitForHydration } from "./helpers/waitForHydration";
import { DATA_DIR_FILE } from "./serverEnv.ts";

const expect = test.expect;

function seedTimer(note: string) {
  const dataDir = readFileSync(DATA_DIR_FILE, "utf8");
  const database = new DatabaseSync(getPaths(dataDir).appDatabaseFile);
  try {
    const now = Date.now();
    database
      .prepare(
        `insert into timer (id, note, kind, cron, local_at, next_run_at, revision, created_at, updated_at)
         values (?, ?, 'cron', '0 8 * * 1', null, ?, 1, ?, ?)`,
      )
      .run(
        crypto.randomUUID(),
        note,
        Date.parse("2099-01-05T08:00:00Z"),
        now,
        now,
      );
  } finally {
    database.close();
  }
}

test.describe("Agent timers", () => {
  test("shows and deletes a timer without WCAG AA violations", async ({
    page,
  }) => {
    const note = `Weekly review ${randomBytes(4).toString("hex")}`;
    seedTimer(note);

    await page.goto("/settings/triggers");
    await waitForHydration(page);
    const item = page
      .getByRole("listitem")
      .filter({ has: page.getByRole("button", { name: note, exact: true }) });
    await expect(item.getByText("0 8 * * 1")).toBeVisible();
    await expect(item.getByText(/2099/)).toBeVisible();
    expect(summarizeViolations(await scanForA11yViolations(page))).toEqual([]);

    await expect(item.getByText("Repeats")).toBeVisible();
    await item.getByRole("button", { name: `Actions for ${note}` }).click();
    await page.getByRole("menuitem", { name: "Delete timer" }).click();
    await page
      .getByRole("alertdialog")
      .getByRole("button", { name: "Delete timer" })
      .click();
    await expect(item).toHaveCount(0);
    await expect(
      page.getByRole("status").filter({ hasText: "Timer deleted." }),
    ).toBeFocused();
  });
});
