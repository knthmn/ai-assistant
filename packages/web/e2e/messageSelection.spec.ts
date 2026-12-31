import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";

import test, { type Page } from "@playwright/test";
import { v7 } from "uuid";

import { getPaths } from "../src/server/paths.ts";
import { scanForA11yViolations, summarizeViolations } from "./helpers/a11y";
import { longPress } from "./helpers/longPress";
import { waitForHydration } from "./helpers/waitForHydration";
import { DATA_DIR_FILE } from "./serverEnv.ts";

const expect = test.expect;
const PHONE = { width: 390, height: 844 };

type Seed = { author: "user" | "assistant"; text: string };

function seedThread(rows: Seed[]) {
  const dataDir = readFileSync(DATA_DIR_FILE, "utf8");
  const database = new DatabaseSync(getPaths(dataDir).appDatabaseFile);
  try {
    const threadId = v7();
    database
      .prepare(
        "insert into chat_thread (id, title, created_at) values (?, ?, ?)",
      )
      .run(threadId, `Select ${randomUUID().slice(0, 8)}`, Date.now());
    const insert = database.prepare(
      "insert into message (id, author, level, text, thread_id, created_at) values (?, ?, 'normal', ?, ?, ?)",
    );
    const ids: string[] = [];
    const now = Date.now();
    rows.forEach((row, index) => {
      const id = v7();
      insert.run(
        id,
        row.author,
        row.text,
        threadId,
        now - (rows.length - index) * 1000,
      );
      ids.push(id);
    });
    database
      .prepare("update chat_thread set read_up_to_id = ? where id = ?")
      .run(ids.at(-1) ?? null, threadId);
    return { threadId, ids };
  } finally {
    database.close();
  }
}

function messageList(page: Page) {
  return page.getByRole("region", { name: "Thread messages" });
}

function article(page: Page, text: string) {
  return messageList(page)
    .getByRole("article")
    .filter({ has: page.getByText(text, { exact: true }) });
}

function selectableRow(page: Page, text: string) {
  return messageList(page)
    .locator("[data-selectable-message]")
    .filter({ has: page.getByText(text, { exact: true }) });
}

function selectionBar(page: Page) {
  return page.locator("header", { has: page.getByText(/^\d+ selected$/u) });
}

async function selectFromToolbar(page: Page, text: string) {
  const more = article(page, text).getByRole("button", {
    name: "More actions",
  });
  await more.focus();
  await page.keyboard.press("Enter");
  await page.getByRole("menuitem", { name: "Select" }).click();
}

test.describe("Message selection", () => {
  test("selects messages, copies them in order and leaves with Escape", async ({
    page,
    context,
  }) => {
    await context.grantPermissions(["clipboard-read", "clipboard-write"]);
    const tag = randomUUID().slice(0, 8);
    const { threadId } = seedThread([
      { author: "user", text: `First ${tag}` },
      { author: "assistant", text: `Second ${tag}` },
      { author: "user", text: `Third ${tag}` },
    ]);
    await page.goto(`/threads/${threadId}`);
    await waitForHydration(page);

    await selectFromToolbar(page, `Third ${tag}`);

    const count = page.getByText("1 selected", { exact: true });
    await expect(count).toBeVisible();
    await expect(
      page.getByRole("checkbox", { name: `Select your message: Third ${tag}` }),
    ).toBeFocused();
    await expect(messageList(page).getByRole("toolbar")).toHaveCount(0);
    await selectableRow(page, `First ${tag}`).click();
    await expect(page.getByText("2 selected", { exact: true })).toBeVisible();
    await selectableRow(page, `Second ${tag}`).click();
    await selectableRow(page, `Second ${tag}`).click();
    await expect(page.getByText("2 selected", { exact: true })).toBeVisible();
    await page.mouse.move(0, 0);
    expect(summarizeViolations(await scanForA11yViolations(page))).toEqual([]);

    await selectionBar(page)
      .getByRole("button", { name: "Copy messages" })
      .click();
    await expect(page.getByText("Messages copied.")).toBeVisible();
    const copied = await page.evaluate(() => navigator.clipboard.readText());
    expect(copied).toMatch(
      new RegExp(`^You, .+\\nFirst ${tag}\\n\\nYou, .+\\nThird ${tag}$`, "u"),
    );
    await expect(page.getByText(/\d+ selected/u)).toBeHidden();

    await selectFromToolbar(page, `Second ${tag}`);
    await expect(count).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(count).toBeHidden();
    await expect(page.getByRole("heading", { name: /^Select / })).toBeVisible();
    await expect(page).toHaveURL(`/threads/${threadId}`);
  });

  test("moves the selected messages to a new thread", async ({ page }) => {
    const tag = randomUUID().slice(0, 8);
    const { threadId } = seedThread([
      { author: "user", text: `Keep ${tag}` },
      { author: "user", text: `Move one ${tag}` },
      { author: "assistant", text: `Move two ${tag}` },
    ]);
    await page.goto(`/threads/${threadId}`);
    await waitForHydration(page);

    await selectFromToolbar(page, `Move one ${tag}`);
    await selectableRow(page, `Move two ${tag}`).click();
    await expect(page.getByText("2 selected", { exact: true })).toBeVisible();
    await selectionBar(page)
      .getByRole("button", { name: "Move to thread" })
      .click();
    await expect(
      page.getByRole("heading", { name: "Move 2 messages" }),
    ).toBeVisible();
    await page.getByRole("radio", { name: /^New thread/u }).click();
    await page.getByRole("button", { name: "Move", exact: true }).click();

    await expect(page.getByText("Moved to a new thread.")).toBeVisible();
    await expect(page.getByText(/\d+ selected/u)).toBeHidden();
    await expect(page.getByText(`Move one ${tag}`)).toBeHidden();
    await expect(page.getByText(`Move two ${tag}`)).toBeHidden();
    await expect(page.getByText(`Keep ${tag}`)).toBeVisible();

    await page.getByRole("button", { name: "Open", exact: true }).click();
    await expect(page).not.toHaveURL(`/threads/${threadId}`);
    await expect(messageList(page).getByText(`Move one ${tag}`)).toBeVisible();
    await expect(messageList(page).getByText(`Move two ${tag}`)).toBeVisible();
  });

  test("returns the focus to the chat when a lost move ended the selection", async ({
    page,
  }) => {
    const tag = randomUUID().slice(0, 8);
    const { threadId } = seedThread([
      { author: "user", text: `Keep ${tag}` },
      { author: "user", text: `Gone ${tag}` },
    ]);
    await page.goto(`/threads/${threadId}`);
    await waitForHydration(page);
    await page.route("**/chat/moveMessage**", async (route) => {
      await route.fetch();
      await route.abort();
    });

    await selectFromToolbar(page, `Gone ${tag}`);
    await selectionBar(page)
      .getByRole("button", { name: "Move to thread" })
      .click();
    const dialog = page.getByRole("dialog", { name: "Move message" });
    await dialog.getByRole("radio", { name: "Main chat" }).click();
    await dialog.getByRole("button", { name: "Move" }).click();
    await expect(dialog.getByText("Could not move the message.")).toBeVisible();
    await expect(page.getByText("1 selected", { exact: true })).toHaveCount(0);
    await dialog.getByRole("button", { name: "Cancel" }).click();

    await expect(dialog).toBeHidden();
    await expect(messageList(page)).toBeFocused();
  });

  test("shows the message info", async ({ page, context }) => {
    await context.grantPermissions(["clipboard-read", "clipboard-write"]);
    const tag = randomUUID().slice(0, 8);
    const { threadId, ids } = seedThread([
      { author: "assistant", text: `Info ${tag}` },
    ]);
    await page.goto(`/threads/${threadId}`);
    await waitForHydration(page);

    const more = article(page, `Info ${tag}`).getByRole("button", {
      name: "More actions",
    });
    await more.focus();
    await page.keyboard.press("Enter");
    await page.getByRole("menuitem", { name: "Info" }).click();

    const dialog = page.getByRole("dialog", { name: "Message info" });
    await expect(dialog.getByText(ids[0] ?? "")).toBeVisible();
    await expect(dialog.getByText("Assistant:", { exact: true })).toBeVisible();
    await expect(dialog.getByText("Normal", { exact: true })).toBeVisible();
    await dialog.evaluate((element) =>
      Promise.all(
        element.getAnimations({ subtree: true }).map((item) => item.finished),
      ),
    );
    expect(summarizeViolations(await scanForA11yViolations(page))).toEqual([]);
    await dialog.getByRole("button", { name: "Copy message ID" }).click();
    await expect(dialog.getByText("Message ID copied.")).toBeVisible();
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(
      ids[0],
    );
  });
});

test.describe("Message menu on touch", () => {
  test.use({ hasTouch: true, isMobile: true, viewport: PHONE });

  test("opens the menu on a long press and leaves selection with back", async ({
    page,
  }) => {
    const tag = randomUUID().slice(0, 8);
    const { threadId } = seedThread([
      { author: "user", text: `Hold me ${tag}` },
      { author: "assistant", text: `Other ${tag}` },
    ]);
    await page.goto(`/threads/${threadId}`);
    await waitForHydration(page);

    await longPress(page, article(page, `Hold me ${tag}`));

    const menu = page.getByRole("menu", { name: "Message actions" });
    await expect(menu).toBeVisible();
    await expect(menu.getByRole("menuitem")).toHaveText([
      "Reply",
      "Copy",
      "Move to thread",
      "Select",
      "Info",
    ]);
    await menu.getByRole("menuitem", { name: "Select" }).click();

    await expect(page.getByText("1 selected", { exact: true })).toBeVisible();
    await selectableRow(page, `Other ${tag}`).tap();
    await expect(page.getByText("2 selected", { exact: true })).toBeVisible();

    await page.goBack();
    await expect(page.getByText(/\d+ selected/u)).toBeHidden();
    await expect(page).toHaveURL(`/threads/${threadId}`);
    await expect(article(page, `Hold me ${tag}`)).toBeVisible();
  });
});
