import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";

import test, { type Page } from "@playwright/test";
import { v7 } from "uuid";

import type { ActivityLevel } from "../src/definitions/activity.defn.ts";
import { getPaths } from "../src/server/paths.ts";
import { scanForA11yViolations, summarizeViolations } from "./helpers/a11y";
import { chooseOption } from "./helpers/select";
import { waitForHydration } from "./helpers/waitForHydration";
import { DATA_DIR_FILE } from "./serverEnv.ts";

const expect = test.expect;

type ActivitySeed = {
  level: ActivityLevel;
  text: string;
  createdAt: number;
  threadId?: string;
  threadRecorded?: boolean;
};

let seededIds: string[] = [];
let seededThreadIds: string[] = [];

function openDatabase() {
  const dataDir = readFileSync(DATA_DIR_FILE, "utf8");
  return new DatabaseSync(getPaths(dataDir).appDatabaseFile, { timeout: 5000 });
}

function seedActivity(rows: ActivitySeed[]) {
  const database = openDatabase();
  try {
    const insert = database.prepare(
      "insert into activity (id, level, text, source_id, thread_id, thread_recorded, created_at) values (?, ?, ?, null, ?, ?, ?)",
    );
    for (const row of rows) {
      const id = v7({ msecs: row.createdAt });
      insert.run(
        id,
        row.level,
        row.text,
        row.threadId ?? null,
        row.threadRecorded === true ? 1 : 0,
        row.createdAt,
      );
      seededIds.push(id);
    }
  } finally {
    database.close();
  }
}

function seedArchivedThread(title: string) {
  const database = openDatabase();
  try {
    const id = v7();
    database
      .prepare(
        "insert into chat_thread (id, title, created_at, archived_at) values (?, ?, ?, ?)",
      )
      .run(id, title, Date.now(), Date.now());
    seededThreadIds.push(id);
    return id;
  } finally {
    database.close();
  }
}

function seedOldEntries(tag: string, threadId: string) {
  const start = Date.parse("2001-01-01T00:00:00Z");
  seedActivity(
    Array.from({ length: 45 }, (_, index) => ({
      level: "info" as const,
      text: `Entry ${tag} ${String(index)}\n\nThe **full** text ${String(index)}`,
      createdAt: start + index * 1000,
      threadId,
      threadRecorded: true,
    })),
  );
}

function pageScrollTop(page: Page) {
  return page
    .locator("[data-page-body]")
    .evaluate((element) => element.scrollTop);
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
  const threadIds = seededThreadIds;
  seededThreadIds = [];
  if (ids.length === 0 && threadIds.length === 0) return;
  const database = openDatabase();
  try {
    const remove = database.prepare("delete from activity where id = ?");
    for (const id of ids) remove.run(id);
    const removeThread = database.prepare(
      "delete from chat_thread where id = ?",
    );
    for (const id of threadIds) removeThread.run(id);
  } finally {
    database.close();
  }
});

test.describe("Activity", () => {
  test("hides skipped entries and keeps the filters in the URL, without WCAG AA violations", async ({
    page,
  }) => {
    const texts = seedRecent(randomBytes(4).toString("hex"));

    await page.goto("/monitoring/activity");
    await waitForHydration(page);
    const row = (name: string) => page.getByRole("button", { name });
    await expect(row(texts.paid)).toBeVisible();
    await expect(row(texts.filed)).toBeVisible();
    await expect(row(texts.failed)).toHaveAccessibleDescription(/^Failed /);
    await expect(row(texts.checked)).toHaveCount(0);
    expect(summarizeViolations(await scanForA11yViolations(page))).toEqual([]);

    await chooseOption(page, "Show", "All entries");
    await expect(page).toHaveURL("/monitoring/activity?level=verbose");
    await expect(row(texts.checked)).toHaveAccessibleDescription(/^Skipped /);

    await chooseOption(page, "Show", "Warnings and failures");
    await chooseOption(page, "Time", "Last hour");
    await expect(page).toHaveURL("/monitoring/activity?level=warning&range=1h");
    await page.reload();
    await waitForHydration(page);
    await expect(row(texts.filed)).toBeVisible();
    await expect(row(texts.failed)).toBeVisible();
    await expect(row(texts.paid)).toHaveCount(0);
    await expect(page.getByRole("combobox", { name: "Show" })).toHaveText(
      "Warnings and failures",
    );
  });

  test("offers to include skipped entries when a search finds nothing", async ({
    page,
  }) => {
    const tag = randomBytes(4).toString("hex");
    const text = `Checked the inbox ${tag}`;
    seedActivity([{ level: "verbose", text, createdAt: Date.now() }]);

    await page.goto("/monitoring/activity");
    await waitForHydration(page);
    await page.getByRole("textbox", { name: "Find in activity" }).fill(tag);
    const list = page.getByRole("region", { name: "Activity", exact: true });
    await expect(
      list.getByText("Skipped entries were not searched."),
    ).toBeVisible();
    await list.getByRole("button", { name: "Include skipped" }).click();

    await expect(page.getByRole("button", { name: text })).toBeVisible();
  });

  test("opens an entry and returns to the reading position with Back", async ({
    page,
  }) => {
    const tag = randomBytes(4).toString("hex");
    seedOldEntries(tag, seedArchivedThread(`Archived ${tag}`));

    await page.goto("/monitoring/activity");
    await waitForHydration(page);
    await page.getByRole("textbox", { name: "Find in activity" }).fill(tag);
    await expect(page.getByText("1 to 20 of 45")).toBeVisible();
    await page.getByRole("button", { name: "Next" }).click();
    await expect(page.getByText("21 to 40 of 45")).toBeVisible();

    const row = page.getByRole("button", { name: `Entry ${tag}` }).nth(14);
    await row.scrollIntoViewIfNeeded();
    const id = await row.getAttribute("data-entry");
    const before = await pageScrollTop(page);
    expect(before).toBeGreaterThan(0);
    await row.click();
    const dialog = page.getByRole("dialog", { name: "Activity entry" });
    await expect(dialog.getByText("full", { exact: true })).toBeVisible();
    expect(summarizeViolations(await scanForA11yViolations(page))).toEqual([]);

    await page.goBack();
    await expect(dialog).toBeHidden();
    await expect(page.locator(`[data-entry="${String(id)}"]`)).toBeFocused();
    expect(Math.abs((await pageScrollTop(page)) - before)).toBeLessThan(2);
  });

  test("opens another entry after a reload with an open entry", async ({
    page,
  }) => {
    const tag = randomBytes(4).toString("hex");
    seedOldEntries(tag, seedArchivedThread(`Archived ${tag}`));
    await page.goto("/monitoring/activity");
    await waitForHydration(page);
    const search = page.getByRole("textbox", { name: "Find in activity" });
    const old = page.getByRole("button", {
      name: `Entry ${tag} 0`,
      exact: true,
    });
    await search.fill(`${tag} 0`);
    await old.click();
    const dialog = page.getByRole("dialog", { name: "Activity entry" });
    await expect(dialog).toBeVisible();

    await page.reload();
    await waitForHydration(page);
    const list = page.getByRole("region", { name: "Activity", exact: true });
    await expect(list.locator("[data-entry]").first()).toBeVisible();
    await search.fill(`${tag} 0`);
    await expect(old).toBeVisible();
    await expect(dialog).toBeHidden();
    await search.fill(`${tag} 1`);
    await page
      .getByRole("button", { name: `Entry ${tag} 1`, exact: true })
      .click();
    await expect(dialog).toBeVisible();
    await page.goBack();
    await expect(dialog).toBeHidden();
    await expect(list.locator("[data-entry]").first()).toBeVisible();
  });

  test("opens at the top after the overview was scrolled", async ({ page }) => {
    const tag = randomBytes(4).toString("hex");
    seedOldEntries(tag, seedArchivedThread(`Archived ${tag}`));
    seedRecent(tag);
    await page.setViewportSize({ width: 390, height: 500 });
    await page.goto("/monitoring/activity");
    await waitForHydration(page);
    await expect(page.locator("[data-entry]").first()).toBeVisible();
    await page.getByRole("link", { name: "Overview" }).click();
    const all = page.getByRole("link", { name: "Show all activity" });
    await all.scrollIntoViewIfNeeded();
    await expect.poll(() => pageScrollTop(page)).toBeGreaterThan(0);
    await all.click();

    await expect(page).toHaveURL(/\/monitoring\/activity/);
    await expect(page.locator("[data-entry]").first()).toBeVisible();
    await expect.poll(() => pageScrollTop(page)).toBe(0);
  });
});

test.describe("Activity on a wide screen", () => {
  test.use({ viewport: { width: 1280, height: 800 } });

  test("returns from the thread of an entry to the entry and its place", async ({
    page,
  }) => {
    const tag = randomBytes(4).toString("hex");
    const title = `Archived ${tag}`;
    seedOldEntries(tag, seedArchivedThread(title));

    await page.goto("/monitoring/activity");
    await waitForHydration(page);
    await page.getByRole("textbox", { name: "Find in activity" }).fill(tag);
    await page.getByRole("button", { name: "Next" }).click();
    await expect(page.getByText("21 to 40 of 45")).toBeVisible();
    const row = page.getByRole("button", { name: `Entry ${tag}` }).nth(14);
    await row.scrollIntoViewIfNeeded();
    const before = await pageScrollTop(page);
    await row.click();
    const dialog = page.getByRole("dialog", { name: "Activity entry" });
    await dialog.getByRole("link", { name: title }).click();
    await expect(page.getByRole("heading", { name: title })).toBeVisible();

    await page.goBack();
    await expect(dialog).toBeVisible();
    await dialog.getByRole("button", { name: "Close" }).first().click();
    await expect(dialog).toBeHidden();
    await expect(page.getByText("21 to 40 of 45")).toBeVisible();
    await expect
      .poll(async () => Math.abs((await pageScrollTop(page)) - before))
      .toBeLessThan(2);
  });
});

test.describe("Monitoring overview", () => {
  test.use({ viewport: { width: 1280, height: 800 } });

  test("shows recent problems and work, and links to the thread", async ({
    page,
  }) => {
    const tag = randomBytes(4).toString("hex");
    const title = `Archived ${tag}`;
    const threadId = seedArchivedThread(title);
    const text = `Could not pay the bill ${tag}`;
    seedActivity([
      {
        level: "failure",
        text,
        createdAt: Date.now() + 60_000,
        threadId,
        threadRecorded: true,
      },
    ]);

    await page.goto("/monitoring");
    await waitForHydration(page);
    await expect(page).toHaveURL("/monitoring/overview");
    await expect(page.getByRole("region", { name: "Now" })).toBeVisible();
    await page
      .getByRole("list", { name: "Warnings and failures" })
      .getByRole("button", { name: text })
      .click();
    await page
      .getByRole("dialog", { name: "Activity entry" })
      .getByRole("link", { name: title })
      .click();
    await expect(page.getByRole("heading", { name: title })).toBeVisible();

    await page.goBack();
    await page.goBack();
    await expect(page.getByRole("button", { name: text })).toBeVisible();
    await expect(page.getByRole("dialog")).toBeHidden();
  });
});
