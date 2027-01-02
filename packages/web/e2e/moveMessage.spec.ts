import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";

import test, { type Page } from "@playwright/test";
import { v7 } from "uuid";

import { getPaths } from "../src/server/paths.ts";
import { scanForA11yViolations, summarizeViolations } from "./helpers/a11y";
import { isPhone, openThreadSearch } from "./helpers/navigation";
import { waitForHydration } from "./helpers/waitForHydration";
import { DATA_DIR_FILE } from "./serverEnv.ts";

const expect = test.expect;
const MOVE_URL = "**/chat/moveMessage**";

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

function seedThread(title: string, texts: string[] = []) {
  return withDatabase((database) => {
    const threadId = v7();
    database
      .prepare(
        "insert into chat_thread (id, title, created_at) values (?, ?, ?)",
      )
      .run(threadId, title, Date.now());
    const insert = database.prepare(
      "insert into message (id, author, level, text, thread_id, created_at) values (?, 'assistant', 'normal', ?, ?, ?)",
    );
    const ids = texts.map((text, index) => {
      const id = v7();
      insert.run(
        id,
        text,
        threadId,
        Date.now() - (texts.length - index) * 1000,
      );
      return id;
    });
    database
      .prepare("update chat_thread set read_up_to_id = ? where id = ?")
      .run(ids.at(-1) ?? null, threadId);
    return { threadId, ids };
  });
}

function threadOf(messageId: string | undefined): unknown {
  return withDatabase(
    (database) =>
      database
        .prepare("select thread_id from message where id = ?")
        .get(messageId ?? "")?.["thread_id"],
  );
}

function list(page: Page) {
  return page.getByRole("region", { name: "Thread messages" });
}

function article(page: Page, text: string) {
  return list(page).getByRole("article").filter({ hasText: text });
}

async function startRename(page: Page) {
  if (isPhone(page)) {
    await page.getByRole("button", { name: "Thread actions" }).click();
    await page.getByRole("menuitem", { name: "Rename" }).click();
  } else {
    await page.getByRole("button", { name: "Rename thread" }).click();
  }
}

async function openMove(page: Page, text: string) {
  const button = article(page, text).getByRole("button", {
    name: "Move to thread",
  });
  await button.focus();
  await page.keyboard.press("Enter");
  const dialog = page.getByRole("dialog", { name: "Move message" });
  await expect(dialog).toBeVisible();
  return { button, dialog };
}

const filler = (count: number) =>
  Array.from({ length: count }, (_, index) => `Filler ${String(index)}`);

test("the message menu takes the focus when it switches to another message", async ({
  page,
}) => {
  const tag = randomUUID().slice(0, 8);
  const { threadId } = seedThread(`Menus ${tag}`, [
    `First ${tag}`,
    `Second ${tag}`,
  ]);
  await page.goto(`/threads/${threadId}`);
  await waitForHydration(page);
  const more = (text: string) =>
    article(page, text).getByRole("button", {
      name: "More actions",
      includeHidden: true,
    });
  const menu = page.getByRole("menu");

  await more(`First ${tag}`).focus();
  await page.keyboard.press("Enter");
  await expect(menu.getByRole("menuitem").first()).toBeFocused();
  await more(`Second ${tag}`).evaluate((button: HTMLElement) => {
    button.click();
  });
  await expect(more(`Second ${tag}`)).toHaveAttribute("aria-expanded", "true");
  await expect(menu).toHaveCount(1);
  await expect(
    menu.locator(":focus").or(menu.and(page.locator(":focus"))),
  ).toHaveCount(1);
  await page.keyboard.press("End");
  await page.keyboard.press("Enter");

  const info = page.getByRole("dialog").filter({ hasText: /info/iu });
  await expect(info).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(info).toBeHidden();
  await expect(
    isPhone(page) ? article(page, `Second ${tag}`) : more(`Second ${tag}`),
  ).toBeFocused();
});

test.describe("Move message", () => {
  test("cancelling keeps the draft and the reading position", async ({
    page,
  }) => {
    const tag = randomUUID().slice(0, 8);
    const { threadId } = seedThread(`From ${tag}`, [
      ...filler(20),
      `Topic ${tag}`,
      ...filler(20),
    ]);
    await page.goto(`/threads/${threadId}`);
    await waitForHydration(page);
    const composer = page.getByRole("textbox", { name: "Reply in thread" });
    await composer.fill("Unsent draft");
    await article(page, `Topic ${tag}`).scrollIntoViewIfNeeded();
    const before = await article(page, `Topic ${tag}`).boundingBox();

    const { button, dialog } = await openMove(page, `Topic ${tag}`);
    await expect(dialog.getByRole("button", { name: "Move" })).toBeDisabled();
    await expect(dialog.getByRole("radio", { checked: true })).toHaveCount(0);
    await expect
      .poll(() =>
        dialog.evaluate(
          (element) => element.getAnimations({ subtree: true }).length,
        ),
      )
      .toBe(0);
    expect(summarizeViolations(await scanForA11yViolations(page))).toEqual([]);
    await dialog.getByRole("button", { name: "Cancel" }).click();

    await expect(dialog).toBeHidden();
    await expect(composer).toHaveValue("Unsent draft");
    await expect(
      isPhone(page) ? article(page, `Topic ${tag}`) : button,
    ).toBeFocused();
    const after = await article(page, `Topic ${tag}`).boundingBox();
    expect(Math.abs((after?.y ?? 0) - (before?.y ?? 0))).toBeLessThan(2);
  });

  test("finds a thread by its title and moves the message", async ({
    page,
  }) => {
    const tag = randomUUID().slice(0, 8);
    const target = seedThread(`Holiday plans ${tag}`);
    for (let index = 0; index < 10; index += 1) {
      seedThread(`Other ${String(index)} ${tag}`);
    }
    const { threadId, ids } = seedThread(`From ${tag}`, [`Topic ${tag}`]);
    await page.goto(`/threads/${threadId}`);
    await waitForHydration(page);

    const { dialog } = await openMove(page, `Topic ${tag}`);
    const find = dialog.getByRole("searchbox", {
      name: "Find a thread by title",
    });
    await find.fill("nothing-like-this");
    await expect(
      dialog.getByText("No open thread title contains “nothing-like-this”."),
    ).toBeVisible();
    await find.press("Escape");
    await expect(find).toHaveValue("");
    await find.fill(`holiday plans ${tag}`);
    await find.press("ArrowDown");
    await page.keyboard.press("ArrowDown");
    await expect(
      dialog.getByRole("radio", { name: `Holiday plans ${tag}` }),
    ).toBeChecked();
    await dialog.getByRole("button", { name: "Move" }).click();

    await expect(
      page.getByText(`Moved to Holiday plans ${tag}.`),
    ).toBeVisible();
    expect(threadOf(ids[0])).toBe(target.threadId);
  });

  test("does not create a second thread when the answer was lost", async ({
    page,
  }) => {
    const tag = randomUUID().slice(0, 8);
    const { threadId, ids } = seedThread(`From ${tag}`, [
      `Topic ${tag}`,
      `Stays ${tag}`,
    ]);
    await page.goto(`/threads/${threadId}`);
    await waitForHydration(page);
    let requests = 0;
    await page.route(MOVE_URL, async (route) => {
      requests += 1;
      await route.fetch();
      await route.abort();
    });

    const { dialog } = await openMove(page, `Topic ${tag}`);
    await dialog.getByRole("radio", { name: /^New thread/u }).click();
    await dialog.getByRole("button", { name: "Move" }).click();
    await expect(dialog.getByText("Could not move the message.")).toBeVisible();
    const created = threadOf(ids[0]);
    expect(created).not.toBe(threadId);

    await dialog.getByRole("button", { name: "Try again" }).click();

    await expect(page.getByText("Moved to a new thread.")).toBeVisible();
    await expect(dialog).toBeHidden();
    expect(requests).toBe(1);
    expect(threadOf(ids[0])).toBe(created);
  });

  test("cannot be cancelled while it runs", async ({ page }) => {
    const tag = randomUUID().slice(0, 8);
    const { threadId } = seedThread(`From ${tag}`, [`Topic ${tag}`]);
    await page.goto(`/threads/${threadId}`);
    await waitForHydration(page);
    const gate = Promise.withResolvers<undefined>();
    await page.route(MOVE_URL, async (route) => {
      await gate.promise;
      await route.continue();
    });

    const { dialog } = await openMove(page, `Topic ${tag}`);
    await dialog.getByRole("radio", { name: "Main chat" }).click();
    await dialog.getByRole("button", { name: "Move" }).click();
    await expect(dialog.getByRole("button", { name: "Cancel" })).toBeDisabled();
    await page.keyboard.press("Escape");
    await expect(dialog).toBeVisible();

    gate.resolve(undefined);
    await expect(page.getByText("Moved to Main chat.")).toBeVisible();
    await expect(dialog).toBeHidden();
  });

  test("fails when offline and moves after another try", async ({
    page,
    context,
  }) => {
    const tag = randomUUID().slice(0, 8);
    const { threadId } = seedThread(`From ${tag}`, [`Topic ${tag}`]);
    await page.goto(`/threads/${threadId}`);
    await waitForHydration(page);
    const { dialog } = await openMove(page, `Topic ${tag}`);
    await dialog.getByRole("radio", { name: "Main chat" }).click();

    await context.setOffline(true);
    await dialog.getByRole("button", { name: "Move" }).click();
    await expect(dialog.getByText("Could not move the message.")).toBeVisible();
    await expect(dialog.getByRole("button", { name: "Cancel" })).toBeEnabled();
    await context.setOffline(false);
    await dialog.getByRole("button", { name: "Try again" }).click();

    await expect(page.getByText("Moved to Main chat.")).toBeVisible();
  });

  test("forgets a chosen thread that is archived meanwhile", async ({
    page,
  }) => {
    const tag = randomUUID().slice(0, 8);
    const target = seedThread(`Target ${tag}`);
    const { threadId } = seedThread(`From ${tag}`, [`Topic ${tag}`]);
    await page.goto(`/threads/${threadId}`);
    await waitForHydration(page);
    const { dialog } = await openMove(page, `Topic ${tag}`);
    await dialog.getByRole("radio", { name: `Target ${tag}` }).click();
    await expect(dialog.getByRole("button", { name: "Move" })).toBeEnabled();

    const other = await page.context().newPage();
    await other.goto(`/threads/${target.threadId}`);
    await waitForHydration(other);
    await other.getByRole("button", { name: "Thread actions" }).click();
    await other.getByRole("menuitem", { name: "Archive" }).click();

    await expect(
      dialog.getByRole("radio", { name: `Target ${tag}` }),
    ).toHaveCount(0);
    await expect(dialog.getByRole("button", { name: "Move" })).toBeDisabled();
  });

  test("clears a choice renamed outside the filter", async ({ page }) => {
    const tag = randomUUID().slice(0, 8);
    const target = seedThread(`Target ${tag}`);
    for (let i = 0; i < 10; i += 1) seedThread(`Other ${String(i)} ${tag}`);
    const { threadId } = seedThread(`From ${tag}`, [`Topic ${tag}`]);
    await page.goto(`/threads/${threadId}`);
    await waitForHydration(page);
    const { dialog } = await openMove(page, `Topic ${tag}`);
    const filter = dialog.getByRole("searchbox", {
      name: "Find a thread by title",
    });
    await filter.fill(`Target ${tag}`);
    await dialog.getByRole("radio", { name: `Target ${tag}` }).click();
    const other = await page.context().newPage();
    await other.goto(`/threads/${target.threadId}`);
    await waitForHydration(other);
    await startRename(other);
    const title = other.getByRole("textbox", { name: "Thread title" });
    await title.fill(`Renamed ${tag}`);
    await title.press("Enter");
    await expect(dialog.getByRole("button", { name: "Move" })).toBeDisabled();
    await filter.fill("");
    await expect(
      dialog.getByRole("radio", { name: `Renamed ${tag}` }),
    ).not.toBeChecked();
  });

  test("moving a match keeps the place in the search", async ({ page }) => {
    const tag = `z${randomUUID().slice(0, 8)}`;
    const { threadId } = seedThread(`From ${tag}`, [
      `First ${tag}`,
      `Second ${tag}`,
      `Third ${tag}`,
    ]);
    await page.goto(`/threads/${threadId}`);
    await waitForHydration(page);
    await openThreadSearch(page);
    const input = page.getByRole("searchbox", {
      name: "Search in this thread",
    });
    await input.fill(tag);
    await input.press("Enter");
    const status = page.getByRole("search").getByRole("status");
    await expect(status).toHaveText("Match 1 of 3");
    await input.press("Enter");
    await expect(status).toHaveText("Match 2 of 3");

    const { dialog } = await openMove(page, `Second ${tag}`);
    await dialog.getByRole("radio", { name: "Main chat" }).click();
    await dialog.getByRole("button", { name: "Move" }).click();

    await expect(status).toHaveText("Match 2 of 2");
    await expect(input).toHaveValue(tag);
    await page.getByRole("button", { name: "Newer match" }).click();
    await expect(status).toHaveText("Match 1 of 2");
  });
});

test.describe("Move message on a phone", () => {
  test.use({
    hasTouch: true,
    isMobile: true,
    viewport: { width: 390, height: 844 },
  });

  test("keeps Cancel and Move above a keyboard that covers the page", async ({
    page,
  }) => {
    const tag = randomUUID().slice(0, 8);
    for (let index = 0; index < 12; index += 1) {
      seedThread(`Long title for topic ${String(index)} that wraps ${tag}`);
    }
    const { threadId } = seedThread(`From ${tag}`, [`Topic ${tag}`]);
    await page.goto(`/threads/${threadId}`);
    await waitForHydration(page);
    const { dialog } = await openMove(page, `Topic ${tag}`);

    await page.evaluate(() => {
      const viewport = window.visualViewport;
      if (viewport === null) return;
      Object.defineProperty(viewport, "height", {
        configurable: true,
        value: 440,
      });
      viewport.dispatchEvent(new Event("resize"));
    });

    for (const name of ["Cancel", "Move"]) {
      await expect
        .poll(async () => {
          const box = await dialog
            .getByRole("button", { name, exact: true })
            .boundingBox();
          return (box?.y ?? 0) + (box?.height ?? Number.POSITIVE_INFINITY);
        })
        .toBeLessThanOrEqual(440);
    }
    const top = (await dialog.boundingBox())?.y ?? -1;
    expect(top).toBeGreaterThanOrEqual(0);
  });
});
