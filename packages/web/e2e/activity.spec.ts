import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";

import test from "@playwright/test";
import { v7 } from "uuid";

import type { ActivityLevel } from "../src/definitions/activity.defn.ts";
import { getPaths } from "../src/server/paths.ts";
import { scanForA11yViolations, summarizeViolations } from "./helpers/a11y";
import { waitForHydration } from "./helpers/waitForHydration";
import { DATA_DIR_FILE } from "./serverEnv.ts";

const expect = test.expect;

type ActivitySeed = {
  level: ActivityLevel;
  text: string;
  createdAt: number;
};

let seededIds: string[] = [];

function openDatabase() {
  const dataDir = readFileSync(DATA_DIR_FILE, "utf8");
  return new DatabaseSync(getPaths(dataDir).appDatabaseFile);
}

function seedActivity(rows: ActivitySeed[]) {
  const database = openDatabase();
  try {
    const insert = database.prepare(
      "insert into activity (id, level, text, source_id, created_at) values (?, ?, ?, null, ?)",
    );
    for (const row of rows) {
      const id = v7({ msecs: row.createdAt });
      insert.run(id, row.level, row.text, row.createdAt);
      seededIds.push(id);
    }
  } finally {
    database.close();
  }
}

function seedRecent(tag: string) {
  const now = Date.now();
  const texts = {
    paid: `Paid the electric bill ${tag}`,
    filed: `Filed the receipt, but could not archive the mail ${tag}`,
    failed: `Could not read the bank statement ${tag}`,
    checked: `Checked the inbox and found nothing new ${tag}`,
  };
  seedActivity([
    {
      level: "info",
      text: texts.paid,
      createdAt: now - 4000,
    },
    {
      level: "warning",
      text: texts.filed,
      createdAt: now - 3000,
    },
    {
      level: "failure",
      text: texts.failed,
      createdAt: now - 2000,
    },
    {
      level: "verbose",
      text: texts.checked,
      createdAt: now - 1000,
    },
  ]);
  return texts;
}

test.afterEach(() => {
  const ids = seededIds;
  seededIds = [];
  if (ids.length === 0) return;
  const database = openDatabase();
  try {
    const remove = database.prepare("delete from activity where id = ?");
    for (const id of ids) remove.run(id);
  } finally {
    database.close();
  }
});

test.describe("Activity", () => {
  test("hides Detail activity until the user lowers the level, without WCAG AA violations", async ({
    page,
  }) => {
    const texts = seedRecent(randomBytes(4).toString("hex"));

    await page.goto("/monitoring/activity");
    await waitForHydration(page);
    const table = page.getByRole("table", { name: "Activity entries" });
    await expect(table.getByText(texts.paid)).toBeVisible();
    await expect(table.getByText(texts.filed)).toBeVisible();
    await expect(table.getByText(texts.failed)).toBeVisible();
    await expect(table.getByText(texts.checked)).toHaveCount(0);
    await expect(
      table.getByRole("row").filter({ hasText: texts.failed }),
    ).toHaveAccessibleName(/^Failed /);
    expect(summarizeViolations(await scanForA11yViolations(page))).toEqual([]);

    await page
      .getByLabel("Minimum level")
      .selectOption({ label: "Detail and above" });
    await expect(page).toHaveURL("/monitoring/activity?level=verbose");
    await expect(table.getByText(texts.checked)).toBeVisible();
    await expect(
      table.getByRole("row").filter({ hasText: texts.checked }),
    ).toHaveAccessibleName(/^Detail /);

    await page
      .getByLabel("Minimum level")
      .selectOption({ label: "Warning and above" });
    await expect(page).toHaveURL("/monitoring/activity?level=warning");
    await expect(table.getByText(texts.filed)).toBeVisible();
    await expect(table.getByText(texts.failed)).toBeVisible();
    await expect(table.getByText(texts.paid)).toHaveCount(0);
    await expect(table.getByText(texts.checked)).toHaveCount(0);

    await page.getByLabel("Time range").selectOption({ label: "Last hour" });
    await expect(page).toHaveURL("/monitoring/activity?level=warning&range=1h");
    await expect(table.getByText(texts.filed)).toBeVisible();
    await expect(table.getByText(texts.failed)).toBeVisible();
  });

  test("restores the filters from the URL", async ({ page }) => {
    const texts = seedRecent(randomBytes(4).toString("hex"));

    await page.goto("/monitoring/activity?level=warning");
    await waitForHydration(page);
    const table = page.getByRole("table", { name: "Activity entries" });
    await expect(table.getByText(texts.filed)).toBeVisible();
    await expect(table.getByText(texts.failed)).toBeVisible();
    await expect(table.getByText(texts.paid)).toHaveCount(0);
    await expect(page.getByLabel("Minimum level")).toHaveValue("warning");

    await page
      .getByLabel("Minimum level")
      .selectOption({ label: "Failed only" });
    await expect(page).toHaveURL("/monitoring/activity?level=failure");
    await expect(table.getByText(texts.filed)).toHaveCount(0);
    await expect(table.getByText(texts.failed)).toBeVisible();

    await page
      .getByLabel("Minimum level")
      .selectOption({ label: "Info and above" });
    await expect(page).toHaveURL("/monitoring/activity");
    await expect(table.getByText(texts.paid)).toBeVisible();
    await expect(table.getByText(texts.checked)).toHaveCount(0);
  });

  test("searches Detail activity too", async ({ page }) => {
    const tag = randomBytes(4).toString("hex");
    const texts = seedRecent(tag);

    await page.goto("/monitoring/activity");
    await waitForHydration(page);
    await expect(
      page
        .getByRole("table", { name: "Activity entries" })
        .getByText(texts.paid),
    ).toBeVisible();
    await page.getByLabel("Search activity").fill(tag);

    await expect(
      page.getByRole("status").filter({
        hasText: `4 activity entries match “${tag}”.`,
      }),
    ).toBeAttached();
    const table = page.getByRole("table", { name: "Activity entries" });
    await expect(table.locator("tbody").getByRole("row")).toHaveCount(4);
    await expect(table.getByText(texts.checked)).toBeVisible();
    await expect(
      page.getByText("Search also includes Detail entries."),
    ).toBeVisible();
  });

  test("loads older activity and moves the focus to it", async ({ page }) => {
    const tag = randomBytes(4).toString("hex");
    const start =
      Date.parse("2001-01-01T00:00:00Z") + Math.floor(Math.random() * 1e9);
    const count = 55;
    seedActivity(
      Array.from({ length: count }, (_, index) => ({
        level: "info" as const,
        text: `Old activity ${tag} ${String(index)}`,
        createdAt: start + index * 1000,
      })),
    );

    await page.goto("/monitoring/activity");
    await waitForHydration(page);
    const table = page.getByRole("table", { name: "Activity entries" });
    const rows = table.locator("tbody").getByRole("row");
    await expect(rows).toHaveCount(50);
    const loadOlder = page.getByRole("button", { name: "Load older activity" });

    await loadOlder.click();
    await expect(rows.nth(50)).toBeFocused();

    const oldest = table.getByText(`Old activity ${tag} 0`, { exact: true });
    await expect(async () => {
      if (await loadOlder.isVisible()) await loadOlder.click();
      await expect(oldest).toBeVisible({ timeout: 1000 });
    }).toPass();
    await expect(
      table.getByText(`Old activity ${tag} ${String(count - 1)}`, {
        exact: true,
      }),
    ).toBeVisible();
  });
});
