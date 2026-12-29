import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";

import test, { type Page } from "@playwright/test";
import { v7 } from "uuid";

import { getPaths } from "../src/server/paths.ts";
import { scanForA11yViolations, summarizeViolations } from "./helpers/a11y";
import { longPress } from "./helpers/longPress";
import { isPhone, openThreadSearch } from "./helpers/navigation";
import { waitForHydration } from "./helpers/waitForHydration";
import { DATA_DIR_FILE } from "./serverEnv.ts";

const expect = test.expect;
const PHONE = { width: 390, height: 844 };

function seedThread(texts: string[]) {
  const dataDir = readFileSync(DATA_DIR_FILE, "utf8");
  const database = new DatabaseSync(getPaths(dataDir).appDatabaseFile, {
    timeout: 5000,
  });
  try {
    const threadId = v7();
    database
      .prepare(
        "insert into chat_thread (id, title, created_at) values (?, ?, ?)",
      )
      .run(threadId, `Search ${randomUUID().slice(0, 8)}`, Date.now());
    const insert = database.prepare(
      "insert into message (id, author, level, text, thread_id, created_at) values (?, 'assistant', 'normal', ?, ?, ?)",
    );
    const now = Date.now();
    const ids = texts.map((text, index) => {
      const id = v7();
      insert.run(id, text, threadId, now - (texts.length - index) * 1000);
      return id;
    });
    database
      .prepare("update chat_thread set read_up_to_id = ? where id = ?")
      .run(ids.at(-1) ?? null, threadId);
    return { threadId };
  } finally {
    database.close();
  }
}

function seedMainMessage(text: string) {
  const dataDir = readFileSync(DATA_DIR_FILE, "utf8");
  const database = new DatabaseSync(getPaths(dataDir).appDatabaseFile, {
    timeout: 5000,
  });
  try {
    database
      .prepare(
        "insert into message (id, author, level, text, thread_id, created_at) values (?, 'assistant', 'normal', ?, null, ?)",
      )
      .run(v7(), text, Date.now());
  } finally {
    database.close();
  }
}

function seedSearchThread(tag: string) {
  return seedThread([
    `Oldest ${tag} note about the dentist`,
    ...Array.from({ length: 120 }, (_, index) => `Filler ${String(index)}`),
    `Newest ${tag}: \`${tag}\` in code and ${tag} in text`,
    "Last message",
  ]);
}

function messageList(page: Page) {
  return page.getByRole("region", { name: "Thread messages" });
}

function searchBox(page: Page) {
  return page.getByRole("searchbox", { name: "Search in this thread" });
}

test.describe("Chat search", () => {
  test("finds messages, loads older ones and steps through the matches", async ({
    page,
  }) => {
    const tag = `z${randomUUID().slice(0, 8)}`;
    const { threadId } = seedSearchThread(tag);
    await page.goto(`/threads/${threadId}`);
    await waitForHydration(page);
    await expect(messageList(page).getByText("Last message")).toBeVisible();
    await expect(
      messageList(page).getByText(`Oldest ${tag}`, { exact: false }),
    ).toHaveCount(0);

    await openThreadSearch(page);
    const input = searchBox(page);
    await expect(input).toBeFocused();
    await input.fill(tag);
    await input.press("Enter");

    const status = page.getByRole("search").getByRole("status");
    await expect(status).toHaveText("Match 1 of 2");
    const newest = messageList(page)
      .getByRole("article")
      .filter({ hasText: `Newest ${tag}` });
    const marks = newest.locator("mark");
    await expect(marks).toHaveText([tag, tag]);
    await expect(marks.first()).toBeInViewport();
    await expect(newest.locator("code")).toHaveText(tag);
    await page.mouse.move(0, 0);
    expect(summarizeViolations(await scanForA11yViolations(page))).toEqual([]);

    await input.press("Enter");
    await expect(status).toHaveText("Match 2 of 2");
    const oldest = messageList(page)
      .getByRole("article")
      .filter({ hasText: `Oldest ${tag}` });
    await expect(oldest.locator("mark").first()).toBeInViewport();
    await expect(input).toBeFocused();

    await input.press("Enter");
    await expect(status).toHaveText("Match 1 of 2");
    await expect(marks.first()).toBeInViewport();

    await input.press("Shift+Enter");
    await expect(status).toHaveText("Match 2 of 2");
    await page.getByRole("button", { name: "Newer match" }).click();
    await expect(status).toHaveText("Match 1 of 2");

    await input.fill("nothing-like-this");
    await expect(status).toHaveText(
      "No message in this thread contains “nothing-like-this”. Main chat and other threads are not searched.",
    );

    await input.press("Escape");
    await expect(input).toBeHidden();
    await expect(
      page.getByRole("button", {
        name: isPhone(page) ? "Thread actions" : "Search in this thread",
      }),
    ).toBeFocused();
    await expect(messageList(page).locator("mark")).toHaveCount(0);
    await expect(page).toHaveURL(`/threads/${threadId}`);
  });

  test("closing returns to the reading position and offers the match", async ({
    page,
  }) => {
    const tag = `z${randomUUID().slice(0, 8)}`;
    const { threadId } = seedSearchThread(tag);
    await page.goto(`/threads/${threadId}`);
    await waitForHydration(page);
    const reading = messageList(page).getByText("Filler 100", { exact: true });
    await reading.evaluate((element) => {
      element.scrollIntoView({ block: "center" });
    });
    const before = await reading.boundingBox();

    await openThreadSearch(page);
    const input = searchBox(page);
    await input.fill(tag);
    await input.press("Enter");
    const status = page.getByRole("search").getByRole("status");
    await expect(status).toHaveText("Match 1 of 2");
    await input.press("Enter");
    const oldest = messageList(page)
      .getByRole("article")
      .filter({ hasText: `Oldest ${tag}` });
    await expect(oldest).toBeInViewport();
    await input.press("Escape");

    await expect(reading).toBeInViewport();
    await expect
      .poll(async () =>
        Math.abs(((await reading.boundingBox())?.y ?? 0) - (before?.y ?? 0)),
      )
      .toBeLessThan(3);
    await page.getByRole("button", { name: "Back to match" }).click();
    await expect(oldest).toBeInViewport();
    await expect(oldest).toBeFocused();
    await expect(
      page.getByRole("button", { name: "Back to match" }),
    ).toBeHidden();
  });

  test("stays at the newest message after sending during a search", async ({
    page,
  }) => {
    const tag = `z${randomUUID().slice(0, 8)}`;
    const { threadId } = seedSearchThread(tag);
    await page.goto(`/threads/${threadId}`);
    await waitForHydration(page);
    await messageList(page)
      .getByText("Filler 100", { exact: true })
      .scrollIntoViewIfNeeded();
    await openThreadSearch(page);
    const input = searchBox(page);
    await input.fill(tag);
    await input.press("Enter");
    await expect(page.getByRole("search").getByRole("status")).toHaveText(
      "Match 1 of 2",
    );

    await page
      .getByRole("textbox", { name: "Reply in thread" })
      .fill("Sent now");
    await page.getByRole("button", { name: "Send" }).click();
    const sent = messageList(page).getByText("Sent now");
    await expect(sent).toBeInViewport();
    await page.getByRole("button", { name: "Close search" }).click();

    await expect(input).toBeHidden();
    await expect(sent).toBeInViewport();
  });

  test("goes to a loaded match while offline", async ({ page, context }) => {
    const tag = `z${randomUUID().slice(0, 8)}`;
    const { threadId } = seedThread([
      `Older ${tag}`,
      ...Array.from({ length: 30 }, (_, index) => `Filler ${String(index)}`),
      `Newer ${tag}`,
    ]);
    await page.goto(`/threads/${threadId}`);
    await waitForHydration(page);
    await openThreadSearch(page);
    const input = searchBox(page);
    await input.fill(tag);
    await input.press("Enter");
    const status = page.getByRole("search").getByRole("status");
    await expect(status).toHaveText("Match 1 of 2");

    await context.setOffline(true);
    await input.press("Enter");

    await expect(status).toHaveText("Match 2 of 2");
    await expect(messageList(page).getByText(`Older ${tag}`)).toBeInViewport();
    await context.setOffline(false);
  });

  test("retries an older match after going offline", async ({
    page,
    context,
  }) => {
    const tag = `z${randomUUID().slice(0, 8)}`;
    const { threadId } = seedSearchThread(tag);
    await page.goto(`/threads/${threadId}`);
    await waitForHydration(page);
    await openThreadSearch(page);
    const input = searchBox(page);
    await input.fill(tag);
    await input.press("Enter");
    const bar = page.getByRole("search");
    await expect(bar.getByRole("status")).toHaveText("Match 1 of 2");
    await context.setOffline(true);
    await input.press("Enter");
    await expect(bar.getByText("Could not load older messages.")).toBeVisible();
    await expect(bar.getByRole("button", { name: "Try again" })).toBeVisible();
    await context.setOffline(false);
    await expect(bar.getByRole("status")).toHaveText("Match 2 of 2");
    await expect(
      messageList(page)
        .getByRole("article")
        .filter({ hasText: `Oldest ${tag}` }),
    ).toBeInViewport();
  });

  test("returns to the matched word in a long answer", async ({ page }) => {
    const tag = `z${randomUUID().slice(0, 8)}`;
    const { threadId } = seedThread([
      `Start ${tag}\n\n${"Paragraph of ordinary text.\n\n".repeat(120)}End`,
    ]);
    await page.goto(`/threads/${threadId}`);
    await waitForHydration(page);
    const start = messageList(page).getByText(`Start ${tag}`, { exact: true });
    await expect(
      messageList(page).getByText("End", { exact: true }),
    ).toBeInViewport();
    await openThreadSearch(page);
    const input = searchBox(page);
    await input.fill(tag);
    await input.press("Enter");
    await expect(messageList(page).locator("mark")).toBeInViewport();
    await input.press("Escape");
    await expect(start).not.toBeInViewport();
    await page.getByRole("button", { name: "Back to match" }).click();
    await expect(start).toBeInViewport();
  });

  test("retries a failed older page without reconnecting", async ({ page }) => {
    const tag = `z${randomUUID().slice(0, 8)}`;
    const { threadId } = seedSearchThread(tag);
    await page.goto(`/threads/${threadId}`);
    await waitForHydration(page);
    await openThreadSearch(page);
    const input = searchBox(page);
    await input.fill(tag);
    await input.press("Enter");
    const bar = page.getByRole("search");
    await expect(bar.getByRole("status")).toHaveText("Match 1 of 2");
    await page.route("**/chat/list**", (route) => route.abort(), { times: 1 });
    await input.press("Enter");
    await bar.getByRole("button", { name: "Try again" }).click();
    await expect(
      messageList(page)
        .getByRole("article")
        .filter({ hasText: `Oldest ${tag}` }),
    ).toBeInViewport();
  });

  test("searches main from its header", async ({ page }) => {
    const tag = `z${randomUUID().slice(0, 8)}`;
    seedMainMessage("Something to search");
    await page.goto("/");
    await waitForHydration(page);

    await page.getByRole("button", { name: "Search in Main chat" }).click();
    const input = page.getByRole("searchbox", { name: "Search in Main chat" });
    await input.fill(tag);

    await expect(page.getByRole("search").getByRole("status")).toHaveText(
      `No message in Main chat contains “${tag}”. Threads are not searched.`,
    );
    await page.getByRole("button", { name: "Close search" }).click();
    await expect(input).toBeHidden();
  });
});

test.describe("Chat search on a phone", () => {
  test.use({ hasTouch: true, isMobile: true, viewport: PHONE });

  test("closes the search with back on a phone", async ({ page }) => {
    const tag = `z${randomUUID().slice(0, 8)}`;
    const { threadId } = seedSearchThread(tag);
    await page.goto(`/threads/${threadId}`);
    await waitForHydration(page);

    await openThreadSearch(page);
    const input = searchBox(page);
    await input.fill(tag);
    await input.press("Enter");
    await expect(page.getByRole("search").getByRole("status")).toHaveText(
      "Match 1 of 2",
    );
    expect(summarizeViolations(await scanForA11yViolations(page))).toEqual([]);

    await page.goBack();
    await expect(input).toBeHidden();
    await expect(page).toHaveURL(`/threads/${threadId}`);
    await expect(messageList(page).getByText("Last message")).toBeVisible();
  });

  test("shows the menu button when a selection covers the search", async ({
    page,
  }) => {
    const text = `Pick ${randomUUID().slice(0, 8)}`;
    seedMainMessage(text);
    await page.goto("/");
    await waitForHydration(page);
    const menu = page.getByRole("button", { name: /^Open menu/u });
    await expect(menu).toBeVisible();
    await page.getByRole("button", { name: "Search in Main chat" }).click();
    await expect(menu).toBeHidden();

    await longPress(
      page,
      page
        .getByRole("region", { name: "Messages" })
        .getByRole("article")
        .filter({ hasText: text }),
    );
    await page.getByRole("menuitem", { name: "Select" }).click();

    await expect(page.getByText("1 selected", { exact: true })).toBeVisible();
    await expect(menu).toBeVisible();
  });
});
