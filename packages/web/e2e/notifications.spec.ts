import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";

import test from "@playwright/test";
import { v7 } from "uuid";

import { getPaths } from "../src/server/paths.ts";
import { scanForA11yViolations, summarizeViolations } from "./helpers/a11y";
import { openNavigation } from "./helpers/navigation";
import { waitForHydration } from "./helpers/waitForHydration";
import { DATA_DIR_FILE } from "./serverEnv.ts";

const expect = test.expect;

function openDatabase() {
  const dataDir = readFileSync(DATA_DIR_FILE, "utf8");
  return new DatabaseSync(getPaths(dataDir).appDatabaseFile);
}

function seedOtherDevice(userAgentSystem: string) {
  const database = openDatabase();
  try {
    const now = Date.now();
    const sessionId = randomBytes(32).toString("hex");
    database
      .prepare(
        "insert into session (id, created_at, expires_at) values (?, ?, ?)",
      )
      .run(sessionId, now, now + 24 * 60 * 60 * 1000);
    database
      .prepare(
        `insert into push_device (id, session_id, transport, endpoint, keys, browser, system, locale, show_content, created_at, last_sent_at)
         values (?, ?, 'webpush', ?, ?, 'Safari', ?, 'en', 1, ?, null)`,
      )
      .run(
        v7(),
        sessionId,
        `https://push.example/${sessionId}`,
        JSON.stringify({ p256dh: "key", auth: "auth" }),
        userAgentSystem,
        now,
      );
  } finally {
    database.close();
  }
}

function seedOldMessages(count: number) {
  const database = openDatabase();
  const ids: string[] = [];
  try {
    const newest = database
      .prepare("select max(created_at) as createdAt from message")
      .get() as { createdAt: number | null };
    const start = Math.max((newest.createdAt ?? 0) + 1, Date.now() - count);
    const insert = database.prepare(
      "insert into message (id, author, text, source_id, created_at) values (?, 'assistant', ?, null, ?)",
    );
    for (let index = 0; index < count; index++) {
      const createdAt = start + index;
      const id = v7({ msecs: createdAt });
      insert.run(id, `Old message ${id}`, createdAt);
      ids.push(id);
    }
  } finally {
    database.close();
  }
  return ids;
}

test.describe("Notifications", () => {
  test("lists and removes another device without WCAG AA violations", async ({
    page,
  }) => {
    const system = `Phone ${randomBytes(4).toString("hex")}`;
    seedOtherDevice(system);

    await page.goto("/settings/general");
    await waitForHydration(page);
    await expect(
      page.getByRole("button", { name: "Turn on notifications" }),
    ).toBeVisible();
    const item = page.getByRole("article", { name: `Safari on ${system}` });
    await expect(item.getByText("Message content shown")).toBeVisible();
    expect(summarizeViolations(await scanForA11yViolations(page))).toEqual([]);

    await item
      .getByRole("button", { name: `Actions for Safari on ${system}` })
      .click();
    await page.getByRole("menuitem", { name: "Remove device" }).click();
    await page
      .getByRole("alertdialog")
      .getByRole("button", { name: "Remove device" })
      .click();
    await expect(item).toHaveCount(0);
    await expect(
      page.getByRole("status").filter({ hasText: "Device removed." }),
    ).toBeFocused();
  });

  test("registers the service worker", async ({ page }) => {
    await page.goto("/");
    await waitForHydration(page);

    const scriptUrl = await page.evaluate(async () => {
      const registration = await navigator.serviceWorker.ready;
      return registration.active?.scriptURL;
    });

    expect(scriptUrl).toMatch(/\/sw\.js$/);
  });

  test("opens a tapped message in an open app", async ({ page }) => {
    const ids = seedOldMessages(60);
    const target = ids[0] ?? "";
    await page.goto("/settings/general");
    await waitForHydration(page);
    await expect(
      page.getByRole("heading", { name: "Settings", level: 1 }),
    ).toBeVisible();

    await page.evaluate((url) => {
      for (const data of [
        { type: "openMessage", url: "//evil.example/" },
        { type: "openMessage", url: "https://evil.example/" },
        { type: "openMessage", url },
      ]) {
        navigator.serviceWorker.dispatchEvent(
          new MessageEvent("message", { data }),
        );
      }
    }, `/?message=${target}`);

    await expect(page.getByText(`Old message ${target}`)).toBeInViewport();
    await expect(page).toHaveURL("/");
    await expect(page.locator(`[data-message-id="${target}"]`)).toBeFocused();
  });

  test("still focuses the next page heading after a tap on the open chat", async ({
    page,
  }) => {
    const ids = seedOldMessages(60);
    const target = ids[0] ?? "";
    await page.goto("/");
    await waitForHydration(page);
    await expect(page.getByRole("textbox", { name: "Message" })).toBeVisible();

    await page.evaluate((url) => {
      navigator.serviceWorker.dispatchEvent(
        new MessageEvent("message", { data: { type: "openMessage", url } }),
      );
    }, `/?message=${target}`);
    await expect(page.locator(`[data-message-id="${target}"]`)).toBeFocused();
    await expect(page).toHaveURL("/");

    await openNavigation(page);
    await page.getByRole("link", { name: "Settings", exact: true }).click();
    await expect(
      page.getByRole("heading", { name: "Settings", level: 1 }),
    ).toBeFocused();
  });

  test("opens the chat at an older message", async ({ page }) => {
    const ids = seedOldMessages(60);
    const target = ids[0] ?? "";

    await page.goto(`/?message=${target}`);
    await waitForHydration(page);

    await expect(page.getByText(`Old message ${target}`)).toBeInViewport();
    await expect(page).toHaveURL("/");
  });
});
