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

function withDatabase<T>(run: (database: DatabaseSync) => T): T {
  const dataDir = readFileSync(DATA_DIR_FILE, "utf8");
  const database = new DatabaseSync(getPaths(dataDir).appDatabaseFile, {
    timeout: 5000,
  });
  try {
    return run(database);
  } finally {
    database.close();
  }
}

function seedThread(database: DatabaseSync, title: string) {
  const threadId = v7();
  database
    .prepare("insert into chat_thread (id, title, created_at) values (?, ?, ?)")
    .run(threadId, title, Date.now());
  return threadId;
}

function seedSuggestion(newTitle: string) {
  return withDatabase((database) => {
    const threadId = seedThread(database, `Source ${randomUUID().slice(0, 8)}`);
    const insert = database.prepare(
      "insert into message (id, author, level, text, thread_id, created_at) values (?, 'user', 'normal', ?, ?, ?)",
    );
    const stay = v7();
    insert.run(stay, "Stays here", threadId, Date.now());
    const move = v7();
    insert.run(move, "Compare flights to Tokyo", threadId, Date.now());
    database
      .prepare(
        "insert into move_suggestion (id, thread, message_ids, target, new_title, created_at) values (?, ?, ?, null, ?, ?)",
      )
      .run(v7(), threadId, JSON.stringify([move]), newTitle, Date.now());
    return { threadId, move };
  });
}

function banner(page: Page) {
  return page.getByRole("region", { name: "Move suggestion" });
}

const seededInMain: string[] = [];
const seededSuggestions: string[] = [];

test.describe("Move suggestions", () => {
  test.describe.configure({ mode: "serial" });

  test.afterEach(() => {
    withDatabase((database) => {
      const removeSuggestion = database.prepare(
        "delete from move_suggestion where id = ?",
      );
      for (const id of seededSuggestions.splice(0)) removeSuggestion.run(id);
      const remove = database.prepare("delete from message where id = ?");
      for (const id of seededInMain.splice(0)) remove.run(id);
    });
  });

  test("moves the suggested messages with one tap", async ({ page }) => {
    const title = `Tokyo ${randomUUID().slice(0, 8)}`;
    const { threadId } = seedSuggestion(title);
    await page.goto(`/threads/${threadId}`);
    await waitForHydration(page);

    await expect(banner(page)).toContainText(
      `Move 1 message to a new thread "${title}"?`,
    );
    await banner(page).getByRole("button", { name: "Show messages" }).click();
    await expect(
      banner(page).getByRole("button", { name: "Hide messages" }),
    ).toBeVisible();
    expect(summarizeViolations(await scanForA11yViolations(page))).toEqual([]);

    await banner(page).getByRole("button", { name: "Move" }).click();

    await expect(banner(page)).toHaveCount(0);
    await expect(
      page.getByRole("textbox", { name: "Reply in thread" }),
    ).toBeFocused();
    const messages = page.getByRole("region", { name: "Thread messages" });
    await expect(
      messages.getByText("Compare flights to Tokyo", { exact: true }),
    ).toHaveCount(0);
    await expect(
      messages.getByText("Stays here", { exact: true }),
    ).toBeVisible();
    await page.getByRole("button", { name: "Open", exact: true }).click();
    await expect(page.getByRole("heading", { name: title })).toBeVisible();
    await expect(
      page.getByText("Compare flights to Tokyo", { exact: true }),
    ).toBeVisible();
  });

  test("dismisses a suggestion and keeps the messages", async ({ page }) => {
    const { threadId } = seedSuggestion("Dismissed");
    await page.goto(`/threads/${threadId}`);
    await waitForHydration(page);

    await banner(page).getByRole("button", { name: "Dismiss" }).click();

    await expect(banner(page)).toHaveCount(0);
    await expect(
      page.getByText("Compare flights to Tokyo", { exact: true }),
    ).toBeVisible();
    await page.reload();
    await waitForHydration(page);
    await expect(
      page.getByText("Compare flights to Tokyo", { exact: true }),
    ).toBeVisible();
    await expect(banner(page)).toHaveCount(0);
  });

  test("shows the messages of a suggestion in main while a thread is open", async ({
    page,
  }) => {
    test.skip(
      test.info().project.name !== "Desktop Chrome",
      "Split view requires a wide screen.",
    );
    await page.setViewportSize({ width: 1920, height: 900 });
    const marker = `Main topic ${randomUUID().slice(0, 8)}`;
    const other = `Open ${randomUUID().slice(0, 8)}`;
    const otherId = withDatabase((database) => {
      const id = seedThread(database, other);
      const message = v7();
      database
        .prepare(
          "insert into message (id, author, level, text, thread_id, created_at) values (?, 'user', 'normal', ?, null, ?)",
        )
        .run(message, marker, Date.now() - 60_000);
      seededInMain.push(message);
      const later = database.prepare(
        "insert into message (id, author, level, text, thread_id, created_at) values (?, 'assistant', 'normal', ?, null, ?)",
      );
      for (let index = 0; index < 60; index++) {
        const id = v7();
        later.run(id, `Later ${String(index)}`, Date.now());
        seededInMain.push(id);
      }
      const suggestionId = v7();
      seededSuggestions.push(suggestionId);
      database
        .prepare(
          "insert into move_suggestion (id, thread, message_ids, target, new_title, created_at) values (?, 'main', ?, null, ?, ?)",
        )
        .run(suggestionId, JSON.stringify([message]), "Main topic", Date.now());
      return id;
    });
    await page.goto(`/threads/${otherId}`);
    await waitForHydration(page);

    await expect(banner(page)).toBeVisible();
    await expect(page.getByText(marker, { exact: true })).toHaveCount(0);

    await banner(page).getByRole("button", { name: "Show messages" }).click();

    await expect(page.getByRole("heading", { name: other })).toBeVisible();
    await expect(page.getByText(marker, { exact: true })).toBeInViewport();
  });
});
