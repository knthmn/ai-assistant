import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";

import test, { type Locator, type Page } from "@playwright/test";
import { v7 } from "uuid";

import { getPaths } from "../src/server/paths.ts";
import { scanForA11yViolations, summarizeViolations } from "./helpers/a11y";
import { waitForHydration } from "./helpers/waitForHydration";
import { DATA_DIR_FILE } from "./serverEnv.ts";

const expect = test.expect;
const PHONE = { width: 390, height: 844 };

type Seed = {
  author: "user" | "assistant";
  text: string;
  replyTo?: number | string;
};

function seedThread(rows: Seed[]) {
  const dataDir = readFileSync(DATA_DIR_FILE, "utf8");
  const database = new DatabaseSync(getPaths(dataDir).appDatabaseFile);
  try {
    const threadId = v7();
    database
      .prepare(
        "insert into chat_thread (id, title, created_at) values (?, ?, ?)",
      )
      .run(threadId, `Reply ${randomUUID().slice(0, 8)}`, Date.now());
    const insert = database.prepare(
      "insert into message (id, author, level, text, thread_id, reply_to_id, created_at) values (?, ?, 'normal', ?, ?, ?, ?)",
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
        typeof row.replyTo === "number"
          ? (ids[row.replyTo] ?? null)
          : (row.replyTo ?? null),
        now - (rows.length - index) * 1000,
      );
      ids.push(id);
    });
    const newest = ids.at(-1) ?? null;
    database
      .prepare("update chat_thread set read_up_to_id = ? where id = ?")
      .run(newest, threadId);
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

async function swipeRight(page: Page, target: Locator, distance: number) {
  const box = await target.boundingBox();
  if (box === null) throw new Error("The message has no box");
  const x = box.x + box.width / 2;
  const y = box.y + box.height / 2;
  const session = await page.context().newCDPSession(page);
  const point = (dx: number) => [{ x: x + dx, y, id: 1 }];
  await session.send("Input.dispatchTouchEvent", {
    type: "touchStart",
    touchPoints: point(0),
  });
  for (let step = 1; step <= 8; step += 1) {
    await session.send("Input.dispatchTouchEvent", {
      type: "touchMove",
      touchPoints: point((distance * step) / 8),
    });
  }
  await session.send("Input.dispatchTouchEvent", {
    type: "touchEnd",
    touchPoints: [],
  });
  await session.detach();
}

test.describe("Message reply", () => {
  test("replies from the toolbar and sends the quote", async ({ page }) => {
    const tag = randomUUID().slice(0, 8);
    const { threadId, ids } = seedThread([
      { author: "user", text: `Question ${tag}` },
      { author: "assistant", text: `Dinner at 7? ${tag}` },
    ]);
    await page.goto(`/threads/${threadId}`);
    await waitForHydration(page);

    const original = article(page, `Dinner at 7? ${tag}`);
    const reply = original.getByRole("button", { name: "Reply" });
    await reply.focus();
    await reply.click();

    const composer = page.getByRole("textbox", { name: "Reply in thread" });
    await expect(composer).toBeFocused();
    const form = page.locator("form", { has: composer });
    await expect(form.getByText(`Dinner at 7? ${tag}`)).toBeVisible();
    await page.mouse.move(0, 0);
    await expect(page.locator("[data-slot=tooltip-content]")).toHaveCount(0);
    expect(summarizeViolations(await scanForA11yViolations(page))).toEqual([]);

    await composer.fill(`Yes ${tag}`);
    const sent = page.waitForRequest("**/api/rpc/chat/send");
    await form.getByRole("button", { name: "Send" }).click();
    expect((await sent).postData()).toContain(`"replyTo":"${ids[1] ?? ""}"`);

    await expect(form.getByText(`Dinner at 7? ${tag}`)).toBeHidden();
    const answer = article(page, `Yes ${tag}`);
    const quote = answer.getByRole("link", {
      name: `In reply to the assistant: Dinner at 7? ${tag}`,
    });
    await expect(quote).toBeVisible();
    await expect(answer).not.toHaveText(/Sending/u);

    await page.reload();
    await waitForHydration(page);
    await expect(quote).toBeVisible();
  });

  test("jumps from the quote to the original in another thread", async ({
    page,
  }) => {
    const tag = randomUUID().slice(0, 8);
    const source = seedThread([
      { author: "assistant", text: `Original ${tag}` },
      ...Array.from({ length: 60 }, (_, index) => ({
        author: index % 2 === 0 ? ("user" as const) : ("assistant" as const),
        text: `Filler ${tag} ${String(index)}`,
      })),
    ]);
    const original = source.ids[0] ?? "";
    const { threadId } = seedThread([
      { author: "user", text: `About that ${tag}`, replyTo: original },
    ]);
    await page.goto(`/threads/${threadId}`);
    await waitForHydration(page);

    const quote = article(page, `About that ${tag}`).getByRole("link", {
      name: `In reply to the assistant: Original ${tag}`,
    });
    await quote.click();

    await expect(page).toHaveURL(new RegExp(`/threads/${source.threadId}`));
    const target = messageList(page).locator(`[data-message-id="${original}"]`);
    await expect(target).toBeFocused();
    await expect(target).toBeInViewport();
    await expect(target).toHaveClass(/ring-2/u);
    await expect(page).not.toHaveURL(/message=/u);
  });
});

test.describe("Swipe to reply", () => {
  test.use({ hasTouch: true, isMobile: true, viewport: PHONE });

  test("starts a reply when a message is swiped right", async ({ page }) => {
    const tag = randomUUID().slice(0, 8);
    const { threadId } = seedThread([
      { author: "user", text: `Swipe me ${tag}` },
      { author: "assistant", text: `Not me ${tag}` },
    ]);
    await page.goto(`/threads/${threadId}`);
    await waitForHydration(page);
    const composer = page.getByRole("textbox", { name: "Reply in thread" });
    const form = page.locator("form", { has: composer });

    await swipeRight(page, article(page, `Swipe me ${tag}`), 30);
    await expect(form.getByText(`Swipe me ${tag}`)).toBeHidden();

    await swipeRight(page, article(page, `Swipe me ${tag}`), 120);
    await expect(form.getByText(`Swipe me ${tag}`)).toBeVisible();
    await expect(form.getByText("You", { exact: true })).toBeVisible();
    await expect(article(page, `Swipe me ${tag}`)).not.toHaveAttribute(
      "style",
      /translate/u,
    );

    await form.getByRole("button", { name: "Cancel reply" }).click();
    await expect(form.getByText(`Swipe me ${tag}`)).toBeHidden();
  });
});
