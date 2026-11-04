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
const DAY_MS = 86_400_000;

type Seed = { author: "user" | "assistant"; text: string; createdAt: number };

function openDatabase() {
  const dataDir = readFileSync(DATA_DIR_FILE, "utf8");
  return new DatabaseSync(getPaths(dataDir).appDatabaseFile);
}

function seedThread(rows: Seed[], readIndex?: number) {
  const database = openDatabase();
  try {
    const threadId = v7();
    database
      .prepare(
        "insert into chat_thread (id, title, created_at) values (?, ?, ?)",
      )
      .run(threadId, `Timeline ${randomUUID().slice(0, 8)}`, Date.now());
    const insert = database.prepare(
      "insert into message (id, author, level, text, thread_id, created_at) values (?, ?, 'normal', ?, ?, ?)",
    );
    const ids = rows.map((row) => {
      const id = v7();
      insert.run(id, row.author, row.text, threadId, row.createdAt);
      return id;
    });
    const readUpTo = readIndex === undefined ? ids.at(-1) : ids[readIndex];
    database
      .prepare("update chat_thread set read_up_to_id = ? where id = ?")
      .run(readUpTo ?? null, threadId);
    return threadId;
  } finally {
    database.close();
  }
}

function manyMessages(tag: string, count: number): Seed[] {
  const now = Date.now();
  return Array.from({ length: count }, (_, index) => ({
    author: index % 2 === 0 ? "user" : "assistant",
    text: `${tag} ${String(index)}`,
    createdAt: now - (count - index) * 1000,
  }));
}

async function postToThread(page: Page, threadId: string, text: string) {
  const response = await page.request.post("/api/rpc/chat/send", {
    headers: { "x-csrf-token": "orpc" },
    data: {
      json: { text, clientKey: randomUUID(), thread: threadId },
      meta: [],
    },
  });
  expect(response.status()).toBe(200);
}

function messageList(page: Page) {
  return page.getByRole("region", { name: "Thread messages" });
}

async function scrollToTop(page: Page) {
  await messageList(page).evaluate((element) => {
    element.scrollTop = 0;
  });
}

test.use({ timezoneId: "UTC" });

test.describe("Chat timeline markers", () => {
  test("shows date dividers and a new messages divider until a send", async ({
    page,
  }) => {
    const now = Date.now();
    const threadId = seedThread(
      [
        { author: "user", text: "Older question", createdAt: now - 3 * DAY_MS },
        {
          author: "assistant",
          text: "Older answer",
          createdAt: now - 3 * DAY_MS,
        },
        { author: "user", text: "Question yesterday", createdAt: now - DAY_MS },
        {
          author: "assistant",
          text: "Answer yesterday",
          createdAt: now - DAY_MS,
        },
        { author: "assistant", text: "Unread reply", createdAt: now },
        { author: "assistant", text: "Second unread reply", createdAt: now },
      ],
      3,
    );
    const marked = page.waitForRequest("**/api/rpc/chat/markThreadRead");
    await page.goto(`/threads/${threadId}`);
    await waitForHydration(page);
    const list = messageList(page);

    const weekday = new Intl.DateTimeFormat("en-US", {
      weekday: "long",
      timeZone: "UTC",
    }).format(now - 3 * DAY_MS);
    await expect(list.getByText(weekday, { exact: true })).toBeVisible();
    await expect(list.getByText("Yesterday", { exact: true })).toBeVisible();
    await expect(list.getByText("Today", { exact: true })).toBeVisible();
    const divider = list.locator("[data-unread-divider]");
    await expect(divider).toHaveText("New messages");
    await expect(
      divider.locator("xpath=following-sibling::*[1]"),
    ).toContainText("Unread reply");
    await expect(
      divider.locator("xpath=following-sibling::*[1]"),
    ).not.toContainText("Answer yesterday");
    expect(summarizeViolations(await scanForA11yViolations(page))).toEqual([]);

    await (await marked).response();
    await expect
      .poll(async () => {
        const response = await page.request.post("/api/rpc/chat/thread", {
          headers: { "x-csrf-token": "orpc" },
          data: { json: { id: threadId }, meta: [] },
        });
        const body = (await response.json()) as { json: { unread: boolean } };
        return body.json.unread;
      })
      .toBe(false);
    await expect(divider).toBeVisible();

    const composer = page.getByRole("textbox", { name: "Reply in thread" });
    await composer.fill("Thanks");
    await page
      .locator("form", { has: composer })
      .getByRole("button", { name: "Send" })
      .click();
    await expect(list.getByText("Thanks", { exact: true })).toBeVisible();
    await expect(divider).toHaveCount(0);
  });

  test("counts new messages below the view and jumps to the newest", async ({
    page,
  }) => {
    const tag = randomUUID().slice(0, 8);
    const threadId = seedThread(manyMessages(tag, 49));
    await page.goto(`/threads/${threadId}`);
    await waitForHydration(page);
    const list = messageList(page);
    await expect(list.getByText(`${tag} 48`, { exact: true })).toBeVisible();

    await scrollToTop(page);
    const jump = page.getByRole("button", { name: /^Jump to latest/ });
    await expect(jump).toHaveAccessibleName("Jump to latest");
    await postToThread(page, threadId, `${tag} live 1`);
    await postToThread(page, threadId, `${tag} live 2`);
    await expect(jump).toHaveAccessibleName("Jump to latest, 2 new messages");
    await expect(jump).toContainText("2");

    await jump.click();
    await expect(
      list.getByText(`${tag} live 2`, { exact: true }),
    ).toBeInViewport();
    await expect(jump).toBeHidden();
  });

  test("jumps to the new messages divider before the bottom", async ({
    page,
  }) => {
    const tag = randomUUID().slice(0, 8);
    const threadId = seedThread(manyMessages(tag, 49), 16);
    await page.goto(`/threads/${threadId}`);
    await waitForHydration(page);
    const list = messageList(page);
    await expect(list.getByText(`${tag} 48`, { exact: true })).toBeVisible();
    const divider = list.locator("[data-unread-divider]");
    await expect(
      divider.locator("xpath=following-sibling::*[1]"),
    ).toContainText(`${tag} 17`);

    await scrollToTop(page);
    await expect(divider).not.toBeInViewport();
    const jump = page.getByRole("button", { name: "Jump to latest" });
    await jump.click();
    await expect(divider).toBeInViewport();
    await expect(
      list.getByText(`${tag} 48`, { exact: true }),
    ).not.toBeInViewport();

    await jump.click();
    await expect(list.getByText(`${tag} 48`, { exact: true })).toBeInViewport();
    await expect(jump).toBeHidden();
  });
});
