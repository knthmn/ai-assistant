import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";

import test, { type Page } from "@playwright/test";
import { v7 } from "uuid";

import { getPaths } from "../src/server/paths.ts";
import { scanForA11yViolations, summarizeViolations } from "./helpers/a11y";
import {
  isPhone,
  openNavigation,
  returnToMainChat,
} from "./helpers/navigation";
import { waitForHydration } from "./helpers/waitForHydration";
import { DATA_DIR_FILE } from "./serverEnv.ts";

const expect = test.expect;

function openDatabase() {
  const dataDir = readFileSync(DATA_DIR_FILE, "utf8");
  return new DatabaseSync(getPaths(dataDir).appDatabaseFile, { timeout: 5000 });
}

function seedMessage(text: string, threadId: string | null = null) {
  const database = openDatabase();
  try {
    const id = v7();
    database
      .prepare(
        "insert into message (id, author, level, text, thread_id, created_at) values (?, 'assistant', 'normal', ?, ?, ?)",
      )
      .run(id, text, threadId, Date.now());
    return id;
  } finally {
    database.close();
  }
}

function markEverythingRead() {
  const database = openDatabase();
  try {
    const newest = database
      .prepare("select max(id) as id from message")
      .get() as { id: string | null };
    if (newest.id === null) return;
    database.prepare("update chat_thread set read_up_to_id = ?").run(newest.id);
    database
      .prepare(
        "insert into chat_main (id, read_up_to_id) values ('main', ?) on conflict (id) do update set read_up_to_id = excluded.read_up_to_id",
      )
      .run(newest.id);
  } finally {
    database.close();
  }
}

function seedThread(title: string) {
  const database = openDatabase();
  try {
    const id = v7();
    database
      .prepare(
        "insert into chat_thread (id, title, created_at) values (?, ?, ?)",
      )
      .run(id, title, Date.now());
    return id;
  } finally {
    database.close();
  }
}

async function openThreadList(page: Page) {
  await openNavigation(page);
  return page.getByRole("region", { name: "Threads" });
}

async function openPhoneSwitcher(page: Page, title: string) {
  if (!isPhone(page)) return;
  await page.getByRole("heading", { name: title }).getByRole("button").click();
}

function threadComposer(page: Page) {
  return page.getByRole("textbox", { name: "Reply in thread" });
}

async function sendInThread(page: Page, text: string) {
  await threadComposer(page).fill(text);
  await page
    .locator("form", { has: threadComposer(page) })
    .getByRole("button", { name: "Send" })
    .click();
}

test.describe("Chat threads", () => {
  test("creates a thread with its first message and renames it", async ({
    page,
  }) => {
    const title = `Trip ${randomUUID().slice(0, 8)}`;
    await page.goto("/");
    await waitForHydration(page);

    const list = await openThreadList(page);
    await list.getByRole("link", { name: "New thread" }).click();
    await sendInThread(page, "Plan the trip");

    await expect(page).toHaveURL(/\/threads\/[0-9a-f-]{36}$/);
    await expect(
      page
        .getByRole("region", { name: "Thread messages" })
        .getByText("Plan the trip"),
    ).toBeVisible();
    await expect(
      page.getByRole("heading", { name: "Unnamed thread" }),
    ).toBeVisible();

    const phone = isPhone(page);
    if (phone) {
      await page.getByRole("button", { name: "Thread actions" }).click();
      await page.getByRole("menuitem", { name: "Rename" }).click();
    } else {
      await page.getByRole("button", { name: "Rename thread" }).click();
    }
    const input = page.getByRole("textbox", { name: "Thread title" });
    await expect(input).toBeFocused();
    await input.fill(title);
    await input.press("Enter");
    await expect(page.getByRole("heading", { name: title })).toBeVisible();
    await expect(
      page.getByRole("button", {
        name: phone ? "Thread actions" : "Rename thread",
      }),
    ).toBeFocused();

    await page.goto("/");
    await expect(
      page
        .getByRole("region", { name: "Messages" })
        .getByRole("link", { name: new RegExp(title) }),
    ).toBeVisible();
  });

  test("moves focus into the panel and back", async ({ page }) => {
    const title = `Focus ${randomUUID().slice(0, 8)}`;
    seedThread(title);
    await page.goto("/");
    await waitForHydration(page);

    const list = await openThreadList(page);
    await list.getByRole("link", { name: new RegExp(title) }).click();
    await expect(page.getByRole("heading", { name: title })).toBeFocused();
    await returnToMainChat(page);

    await expect(page).toHaveURL("/");
    await expect(
      page.getByRole("heading", { name: "Main chat" }),
    ).toBeFocused();
  });

  test("sends once from a draft and focuses the new thread's composer", async ({
    page,
  }) => {
    await page.route("**/api/rpc/chat/send", async (route) => {
      await new Promise((resolve) => setTimeout(resolve, 1000));
      await route.continue();
    });
    await page.goto("/threads/new");
    await waitForHydration(page);

    await sendInThread(page, "First in the draft");
    await expect(
      page.getByText("You can send more once the thread exists."),
    ).toBeVisible();

    await expect(page).toHaveURL(/\/threads\/[0-9a-f-]{36}$/);
    await expect(threadComposer(page)).toBeFocused();
  });

  test("stays where the user went while a draft send finishes", async ({
    page,
  }) => {
    await page.route("**/api/rpc/chat/send", async (route) => {
      await new Promise((resolve) => setTimeout(resolve, 1000));
      await route.continue();
    });
    await page.goto("/threads/new");
    await waitForHydration(page);

    const sent = page.waitForResponse("**/api/rpc/chat/send");
    await sendInThread(page, "Sent before leaving");
    await returnToMainChat(page);
    await expect(page).toHaveURL("/");
    await (await sent).finished();
    await page.evaluate(
      () =>
        new Promise((resolve) => {
          setTimeout(resolve, 500);
        }),
    );

    await expect(page).toHaveURL("/");
  });

  test("edits a failed reply without losing another draft or its files", async ({
    page,
  }) => {
    const threadId = seedThread("Edit a reply");
    seedMessage("When?", threadId);
    await page.route("**/api/rpc/chat/send", (route) => route.abort());
    await page.goto(`/threads/${threadId}`);
    await waitForHydration(page);
    const field = threadComposer(page);
    const form = page.locator("form", { has: field });
    const files = form.locator("input[type=file]:not([capture])");
    const list = page.getByRole("region", { name: "Thread messages" });
    const reply = list.getByRole("button", { name: "Reply", exact: true });
    await reply.focus();
    await reply.click();
    await files.setInputFiles({
      name: "first.txt",
      mimeType: "text/plain",
      buffer: Buffer.from("time"),
    });
    await sendInThread(page, "After lunch");
    await list.getByRole("button", { name: "Discard" }).click();
    await expect(list.getByRole("button", { name: "Undo" })).toBeFocused();
    await list.getByRole("button", { name: "Undo" }).click();
    await field.fill("Other draft");
    await files.setInputFiles({
      name: "second.txt",
      mimeType: "text/plain",
      buffer: Buffer.from("date"),
    });
    await list.getByRole("button", { name: "Edit", exact: true }).click();
    await expect(field).toHaveValue("After lunch");
    await expect(field).toBeFocused();
    await expect(form.getByTitle("first.txt")).toBeVisible();
    await expect(
      form.getByRole("button", { name: "Cancel reply" }),
    ).toBeVisible();
    await field.fill("After breakfast");
    const swap = form.getByRole("button", { name: "Swap" });
    await swap.click();
    await expect(field).toHaveValue("Other draft");
    await expect(form.getByTitle("second.txt")).toBeVisible();
    await expect(
      form.getByRole("button", { name: "Cancel reply" }),
    ).toBeHidden();
    await swap.click();
    await expect(field).toHaveValue("After breakfast");
    await page.reload();
    await waitForHydration(page);
    await expect(field).toHaveValue("Other draft");
    await expect(swap).toBeHidden();
    await expect(form.getByTitle("first.txt")).toBeHidden();
  });

  test("leaves Main chat untouched when a thread edit finishes in the background", async ({
    page,
  }) => {
    const title = `Other chat ${randomUUID().slice(0, 8)}`;
    const threadId = seedThread(title);
    const release = Promise.withResolvers<undefined>();
    await page.route("**/api/rpc/chat/send", (route) => route.abort());
    await page.route("**/api/rpc/chat/delivery", async (route) => {
      await release.promise;
      await route.continue();
    });
    await page.goto(`/threads/${threadId}`);
    await waitForHydration(page);
    const field = threadComposer(page);
    await page
      .locator("form", { has: field })
      .locator("input[type=file]:not([capture])")
      .setInputFiles({
        name: "local.txt",
        mimeType: "text/plain",
        buffer: Buffer.from("local"),
      });
    await sendInThread(page, "Only here");
    const list = page.getByRole("region", { name: "Thread messages" });
    const response = page.waitForResponse("**/api/rpc/chat/delivery");
    await list.getByRole("button", { name: "Edit", exact: true }).click();
    await expect(list.getByText("Checking delivery…")).toBeVisible();
    await returnToMainChat(page);
    const main = page.getByRole("textbox", { name: "Message", exact: true });
    await main.fill("Main draft");
    release.resolve(undefined);
    await (await response).finished();
    await expect(page).toHaveURL("/");
    await expect(main).toHaveValue("Main draft");
    await expect(main).toBeFocused();
    await expect(page.getByTitle("local.txt")).toBeHidden();
    const threads = await openThreadList(page);
    await threads.getByRole("link", { name: new RegExp(title) }).click();
    await expect(field).toHaveValue("Only here");
    await expect(page.getByTitle("local.txt")).toBeVisible();
  });

  test("checks a lost send response before offering a second copy in a new thread", async ({
    page,
  }) => {
    const text = `Lost response ${randomUUID()}`;
    await page.route("**/api/rpc/chat/send", async (route) => {
      await route.fetch();
      await route.abort();
    });
    await page.goto("/threads/new");
    await waitForHydration(page);
    await sendInThread(page, text);
    await page
      .getByRole("region", { name: "Thread messages" })
      .getByRole("button", { name: "Edit", exact: true })
      .click();
    await expect(page).toHaveURL(/\/threads\/[0-9a-f-]{36}$/);
    await expect(threadComposer(page)).toHaveValue("");
    await expect(
      page
        .getByRole("region", { name: "Thread messages" })
        .getByText(text, { exact: true }),
    ).toHaveCount(1);
  });

  test("keeps focus in Main during a new thread delivery check in split view", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 2200, height: 900 });
    const release = Promise.withResolvers<undefined>();
    await page.route("**/api/rpc/chat/send", async (route) => {
      await route.fetch();
      await route.abort();
    });
    await page.route("**/api/rpc/chat/delivery", async (route) => {
      await release.promise;
      await route.continue();
    });
    await page.goto("/threads/new");
    await waitForHydration(page);
    const field = threadComposer(page);
    await field.fill("First message");
    await page
      .locator("form", { has: field })
      .getByRole("button", { name: "Send" })
      .press("Enter");
    const list = page.getByRole("region", { name: "Thread messages" });
    await list.getByRole("button", { name: "Edit", exact: true }).click();
    const main = page.getByRole("textbox", { name: "Message", exact: true });
    await main.fill("In Main");
    release.resolve(undefined);
    await expect(page).toHaveURL(/\/threads\/[0-9a-f-]{36}$/);
    await expect(threadComposer(page)).toBeVisible();
    await expect(main).toBeFocused();
    await page.keyboard.type(" chat");
    await expect(main).toHaveValue("In Main chat");
  });

  test("moves a failed send to Main chat only on request when the thread is gone", async ({
    page,
  }) => {
    const threadId = seedThread("Missing");
    await page.route("**/api/rpc/chat/send", (route) =>
      route.fulfill({
        status: 404,
        json: {
          json: {
            defined: true,
            code: "THREAD_NOT_FOUND",
            status: 404,
            message: "The thread does not exist",
          },
        },
      }),
    );
    await page.addInitScript(() => {
      localStorage.setItem("chat-draft:main", "Keep in Main");
    });
    await page.goto(`/threads/${threadId}`);
    await waitForHydration(page);
    const field = threadComposer(page);
    const form = page.locator("form", { has: field });
    await form.locator("input[type=file]:not([capture])").setInputFiles({
      name: "draft.txt",
      mimeType: "text/plain",
      buffer: Buffer.from("draft"),
    });
    await sendInThread(page, "Move this");
    const list = page.getByRole("region", { name: "Thread messages" });
    await expect(list.getByRole("button", { name: "Copy text" })).toBeVisible();
    await field.fill("Keep in thread");
    await expect(form.getByRole("button", { name: "Send" })).toBeDisabled();
    await list.getByRole("button", { name: "Move to Main chat" }).click();
    await expect(page).toHaveURL("/");
    const main = page.getByRole("textbox", { name: "Message", exact: true });
    await expect(main).toHaveValue("Move this");
    await expect(main).toBeFocused();
    await expect(page.getByTitle("draft.txt")).toBeVisible();
    await page.getByRole("button", { name: "Swap" }).click();
    await expect(main).toHaveValue("Keep in Main");
    await expect(page.getByTitle("draft.txt")).toBeHidden();
    await page.goBack();
    await expect(field).toHaveValue("Keep in thread");
  });

  test("shows a missing thread", async ({ page }) => {
    await page.goto(`/threads/${v7()}`);
    await waitForHydration(page);

    await expect(
      page.getByRole("heading", { name: "Thread not found" }),
    ).toBeVisible();
    await expect(page.getByText("This thread does not exist.")).toBeVisible();
  });

  test("moves a message into a new thread", async ({ page }) => {
    const text = `Side topic ${randomUUID().slice(0, 8)}`;
    seedMessage(text);
    await page.goto("/");
    await waitForHydration(page);

    const messages = page.getByRole("region", { name: "Messages" });
    const message = messages.getByRole("article").filter({ hasText: text });
    const move = message.getByRole("button", { name: "Move to thread" });
    await move.focus();
    await move.click();
    await page.getByRole("radio", { name: /^New thread/u }).click();
    await page.getByRole("button", { name: "Move", exact: true }).click();

    await expect(page.getByText("Moved to a new thread.")).toBeVisible();
    await expect(messages.getByText(text)).toBeHidden();
    await page.getByRole("button", { name: "Open", exact: true }).click();

    await expect(page).toHaveURL(/\/threads\/[0-9a-f-]{36}/);
    await expect(
      page.getByRole("region", { name: "Thread messages" }).getByText(text),
    ).toBeVisible();
  });

  test("archives and unarchives a thread", async ({ page }) => {
    const title = `Archive ${randomUUID().slice(0, 8)}`;
    const threadId = seedThread(title);
    seedMessage("Archived content", threadId);
    await page.goto(`/threads/${threadId}`);
    await waitForHydration(page);

    await expect(page.getByRole("heading", { name: title })).toBeVisible();
    const badge = page
      .locator("header", { has: page.getByRole("heading", { name: title }) })
      .getByText("Archived", { exact: true });
    await page.getByRole("button", { name: "Thread actions" }).click();
    await page.getByRole("menuitem", { name: "Archive" }).click();
    await expect(badge).toBeVisible();

    await page.getByRole("button", { name: "Thread actions" }).click();
    await page.getByRole("menuitem", { name: "Unarchive" }).click();
    await expect(badge).toBeHidden();
  });

  test("opens a notification link in the message's thread", async ({
    page,
  }) => {
    const title = `Moved ${randomUUID().slice(0, 8)}`;
    const threadId = seedThread(title);
    const messageId = seedMessage(`Reply in ${title}`, threadId);

    await page.goto(`/?message=${messageId}`);
    await waitForHydration(page);

    await expect(page).toHaveURL(`/threads/${threadId}`);
    await expect(page.getByRole("heading", { name: title })).toBeVisible();
    await expect(page.getByText(`Reply in ${title}`)).toBeVisible();
  });

  test("keeps a draft per thread", async ({ page }) => {
    const title = `Drafts ${randomUUID().slice(0, 8)}`;
    const threadId = seedThread(title);
    seedMessage("Thread content", threadId);
    await page.goto("/");
    await waitForHydration(page);
    const mainComposer = page.getByRole("textbox", { name: "Message" });
    await mainComposer.fill("Main draft");

    await page.goto(`/threads/${threadId}`);
    await waitForHydration(page);
    await expect(page.getByRole("heading", { name: title })).toBeVisible();
    await expect(threadComposer(page)).toHaveValue("");
    await threadComposer(page).fill("Thread draft");

    await page.goto("/");
    await waitForHydration(page);
    await expect(mainComposer).toHaveValue("Main draft");
    await page.goto(`/threads/${threadId}`);
    await expect(threadComposer(page)).toHaveValue("Thread draft");
  });

  test("clears the unread dot after the thread was seen", async ({ page }) => {
    const title = `Unread ${randomUUID().slice(0, 8)}`;
    const threadId = seedThread(title);
    seedMessage("A reply you have not seen", threadId);
    await page.goto("/threads");
    await waitForHydration(page);
    const list = page.getByRole("navigation", { name: "Threads" });
    await expect(
      list.getByRole("link", { name: `${title} Unread` }),
    ).toBeVisible();

    await list.getByRole("link", { name: new RegExp(title) }).click();
    await expect(page.getByText("A reply you have not seen")).toBeVisible();
    await returnToMainChat(page);
    const sidebar = await openThreadList(page);

    await expect(
      sidebar.getByRole("link", { name: title, exact: true }),
    ).toBeVisible();
  });

  test("shows the thread list without WCAG AA violations", async ({ page }) => {
    const title = `A11y ${randomUUID().slice(0, 8)}`;
    const threadId = seedThread(title);
    seedMessage("Unread reply", threadId);
    await page.goto("/");
    await waitForHydration(page);

    const list = await openThreadList(page);
    await expect(
      list.getByRole("link", { name: new RegExp(title) }),
    ).toBeVisible();
    expect(summarizeViolations(await scanForA11yViolations(page))).toEqual([]);
  });
});

test.describe("Thread navigation", () => {
  const ids: string[] = [];
  function addThread(title: string) {
    const id = seedThread(title);
    ids.push(id);
    return id;
  }

  test.afterEach(() => {
    const database = openDatabase();
    try {
      const messages = database.prepare(
        "delete from message where thread_id = ?",
      );
      const threads = database.prepare("delete from chat_thread where id = ?");
      for (const id of ids.splice(0)) {
        messages.run(id);
        threads.run(id);
      }
    } finally {
      database.close();
    }
  });

  test("keeps a newly read thread in place until leaving it", async ({
    page,
  }) => {
    const tag = randomUUID().slice(0, 8);
    const older = `Earlier ${tag}`;
    const latest = `Latest ${tag}`;
    seedMessage("First reply", addThread(older));
    seedMessage("Next reply", addThread(latest));
    await page.goto("/");
    await waitForHydration(page);
    const list = await openThreadList(page);
    await list.getByRole("link", { name: `${latest} Unread` }).click();
    const heading = page.getByRole("heading", { name: latest });
    await expect(heading).toBeFocused();
    await openPhoneSwitcher(page, latest);
    await expect(
      list.getByRole("link", { name: latest, exact: true }),
    ).toHaveAttribute("aria-current", "page");
    const pair = list.getByRole("link", { name: new RegExp(tag) });
    await expect(pair).toHaveText([latest, older]);
    await page.keyboard.press("Escape");
    await returnToMainChat(page);
    await openNavigation(page);
    await expect(pair).toHaveText([older, latest]);
  });

  for (const viewport of [
    { width: 1280, height: 600 },
    { width: 844, height: 390 },
  ]) {
    test(`shortened titles stay inside the scrolling list at ${viewport.width}px`, async ({
      page,
    }) => {
      const tag = randomUUID().slice(0, 8);
      const prefix = `Travel plans for the summer holidays ${tag}`;
      const title = `${prefix} north`;
      addThread(title);
      addThread(`${prefix} south`);
      for (let i = 0; i < 42; i++) addThread(`Trip ${tag} ${String(i)}`);
      await page.setViewportSize(viewport);
      await page.goto("/");
      await waitForHydration(page);
      const list = await openThreadList(page);
      const row = list.getByRole("link", { name: title, exact: true });
      await expect(row.getByText(/… north$/)).toBeAttached();
      await expect(row).not.toBeInViewport();
      const height = () =>
        page.evaluate(() => document.documentElement.scrollHeight);
      expect(await height()).toBeLessThanOrEqual(viewport.height);
      await row.scrollIntoViewIfNeeded();
      await expect(row).toBeInViewport({ ratio: 0.99 });
      expect(await height()).toBeLessThanOrEqual(viewport.height);
    });
  }

  test("uses the keyboard to find and rename a thread, preserving rejected input", async ({
    page,
  }) => {
    const tag = randomUUID().slice(0, 8);
    const common = `Survey ${tag} for the neighbourhood garden and the footpath by the new housing development `;
    const before = `${common}latest`;
    const after = `Revised ${tag}`;
    for (let i = 0; i < 43; i++) addThread(`${common}${String(i)}`);
    addThread(before);
    await page.goto("/");
    await waitForHydration(page);
    const list = await openThreadList(page);
    const search = list.getByRole("searchbox", {
      name: "Find a thread by title",
    });
    await search.fill(tag);
    const rows = list.getByRole("list").getByRole("link");
    await expect(rows).toHaveCount(44);
    await search.press("ArrowDown");
    await expect(rows.first()).toBeFocused();
    await page.keyboard.press("ArrowUp");
    await expect(search).toBeFocused();
    await search.press("ArrowDown");
    await page.keyboard.press("End");
    await expect(rows.last()).toBeFocused();
    await page.keyboard.press("ArrowUp");
    await expect(rows.nth(42)).toBeFocused();
    await page.keyboard.press("Home");
    await page.keyboard.press("Tab");
    const trigger = list.getByRole("button", {
      name: `Actions for ${before}`,
    });
    await expect(trigger).toBeFocused();
    await trigger.press("Enter");
    await expect(page.getByRole("menu").getByText(before)).toBeVisible();
    await page.getByRole("menuitem", { name: "Rename" }).press("Enter");
    const title = list.getByRole("textbox", { name: "Thread title" });
    await expect(title).toBeFocused();
    await title.fill("Discard this edit");
    await title.press("Escape");
    await expect(trigger).toBeFocused();
    await trigger.press("Enter");
    await page.getByRole("menuitem", { name: "Rename" }).press("Enter");
    await title.fill("x".repeat(101));
    await title.press("Enter");
    await expect(title).toHaveValue("x".repeat(101));
    await expect(title).toHaveAttribute("aria-invalid", "true");
    await list.getByRole("button", { name: "Cancel" }).click();
    await expect(trigger).toBeFocused();
    await trigger.press("Enter");
    await page.getByRole("menuitem", { name: "Rename" }).press("Enter");
    await title.fill(after);
    await page.route("**/api/rpc/chat/updateThread", (route) => route.abort(), {
      times: 1,
    });
    await title.press("Enter");
    await expect(list.getByText("Could not rename the thread.")).toBeVisible();
    await expect(title).toHaveValue(after);
    await list
      .getByRole("button", { name: `Actions for ${common}42`, exact: true })
      .click();
    await page.getByRole("menuitem", { name: "Rename" }).click();
    await expect(title).toHaveValue(`${common}42`);
    await title.press("Escape");
    await trigger.click();
    await page.getByRole("menuitem", { name: "Rename" }).click();
    await expect(title).toHaveValue(after);
    await list.getByRole("button", { name: "Try again" }).click();
    await expect(
      list.getByRole("button", { name: `Actions for ${after}` }),
    ).toBeFocused();
    await expect(list.getByRole("link", { name: after })).toBeVisible();
    await list
      .getByRole("button", { name: `Actions for ${after}` })
      .press("Enter");
    await page.getByRole("menuitem", { name: "Rename" }).press("Enter");
    await title.fill(`Final ${tag}`);
    await search.focus();
    await expect(
      list.getByRole("link", { name: `Final ${tag}` }),
    ).toBeVisible();
    await search.press("Escape");
    await expect(search).toHaveValue("");
    await expect(
      search
        .or(list.getByRole("link", { name: "New thread" }))
        .and(page.locator(":focus")),
    ).toHaveCount(1);
    await expect
      .poll(() => page.evaluate(() => document.documentElement.scrollWidth))
      .toBeLessThanOrEqual(page.viewportSize()?.width ?? 0);
  });

  test("recovers a rename that failed after leaving the title dropdown", async ({
    page,
  }) => {
    const tag = randomUUID().slice(0, 8);
    const before = `Project ${tag}`;
    const after = `Next project ${tag}`;
    const id = addThread(before);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`/threads/${id}`);
    await waitForHydration(page);
    const toggle = page
      .getByRole("heading", { name: before })
      .getByRole("button");
    const list = page.getByRole("region", { name: "Threads" });
    const trigger = list.getByRole("button", { name: `Actions for ${before}` });
    const rename = page.getByRole("menuitem", { name: "Rename" });
    const input = list.getByRole("textbox", { name: "Thread title" });
    await toggle.click();
    await trigger.click();
    await rename.click();
    await input.fill(after);
    await page.route(
      "**/api/rpc/chat/updateThread",
      async (route) => {
        await list.waitFor({ state: "hidden" });
        await route.abort();
      },
      { times: 1 },
    );
    await input.blur();
    await toggle.click();
    await expect(
      page.getByText(
        "Could not rename the thread. Choose Rename in the thread list to try again.",
      ),
    ).toBeVisible();
    await toggle.click();
    await trigger.click();
    await rename.click();
    await expect(input).toHaveValue(after);
    await expect(list.getByRole("button", { name: "Try again" })).toBeVisible();
    await list.getByRole("button", { name: "Cancel" }).click();
    await expect(trigger).toBeFocused();
  });

  test("archives from a row, offers Undo and restores from the archive", async ({
    page,
  }) => {
    const title = `Archive in place ${randomUUID().slice(0, 8)}`;
    const next = `Next ${randomUUID().slice(0, 8)}`;
    addThread(next);
    addThread(title);
    await page.goto("/");
    await waitForHydration(page);
    const list = await openThreadList(page);
    const trigger = list.getByRole("button", { name: `Actions for ${title}` });
    const archive = page.getByRole("menuitem", {
      name: "Archive",
      exact: true,
    });
    await trigger.click();
    await archive.click();
    await expect(trigger).toBeHidden();
    await expect(list.getByRole("link", { name: next })).toBeFocused();
    await page.getByRole("button", { name: "Undo" }).click();
    await expect(trigger).toBeVisible();
    await trigger.click();
    await archive.click();
    await expect(trigger).toBeHidden();
    await list.getByRole("button", { name: /Archived threads/ }).click();
    await trigger.click();
    await page.getByRole("menuitem", { name: "Unarchive" }).click();
    await expect(trigger).toBeHidden();
    await list.getByRole("button", { name: /Back to open threads/ }).click();
    await expect(trigger).toBeVisible();
    await expect(page).toHaveURL("/");
  });

  test("Back from row media returns to the chat, not the phone menu", async ({
    page,
  }) => {
    const title = `Trip ${randomUUID().slice(0, 8)}`;
    const id = addThread(title);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/");
    await waitForHydration(page);
    const list = await openThreadList(page);
    async function openMediaAndGoBack() {
      await list.getByRole("button", { name: `Actions for ${title}` }).click();
      await page
        .getByRole("menuitem", { name: "Media, links and docs" })
        .click();
      await expect(page).toHaveURL(new RegExp(`scope=${id}`));
      await page.goBack();
      await expect(list).toBeHidden();
    }
    await openMediaAndGoBack();
    await expect(page).toHaveURL("/");
    await openNavigation(page);
    await list.getByRole("link", { name: title }).click();
    await openPhoneSwitcher(page, title);
    await openMediaAndGoBack();
    await expect(page).toHaveURL(`/threads/${id}`);
  });

  test("opens the selected row’s links without opening that chat", async ({
    page,
  }) => {
    const tag = randomUUID().slice(0, 8);
    const title = `Travel ${tag}`;
    const id = addThread(title);
    const url = `https://example.com/${tag}`;
    await page.goto(`/threads/${id}`);
    await waitForHydration(page);
    await sendInThread(page, `Check [travel options](${url})`);
    await expect(
      page
        .getByRole("region", { name: "Thread messages" })
        .getByText(/travel options/),
    ).toBeVisible();
    await returnToMainChat(page);
    await expect(page).toHaveURL("/");
    const list = await openThreadList(page);
    await list.getByRole("button", { name: `Actions for ${title}` }).click();
    await page.getByRole("menuitem", { name: "Media, links and docs" }).click();
    await expect(
      page.getByRole("heading", { name: "Media, links and docs" }),
    ).toBeFocused();
    await expect(page).toHaveURL(new RegExp(`scope=${id}`));
    await page.getByRole("tab", { name: "Links" }).click();
    await expect(
      page.getByRole("tabpanel").getByRole("link", { name: /travel options/ }),
    ).toHaveAttribute("href", url);
    await page
      .getByRole("link", { name: /^(Close media|Back to chat)/ })
      .click();
    await expect(page).toHaveURL("/");
    await expect(
      page.getByRole("heading", { name: "Main chat" }),
    ).toBeFocused();
  });
});

test.describe("Chat threads on a wide screen", () => {
  test.use({ viewport: { width: 1280, height: 800 } });

  test("marks the thread as the current page", async ({ page }) => {
    const title = `Nav ${randomUUID().slice(0, 8)}`;
    const threadId = seedThread(title);
    await page.goto(`/threads/${threadId}`);
    await waitForHydration(page);

    await expect(
      page
        .getByRole("navigation", { name: "Main" })
        .getByRole("link", { name: title }),
    ).toHaveAttribute("aria-current", "page");
  });
});

test.describe("Chat threads on a screen too narrow for two chats", () => {
  test.use({ viewport: { width: 2079, height: 800 } });

  test("shows the thread in place of main", async ({ page }) => {
    const title = `Single ${randomUUID().slice(0, 8)}`;
    const threadId = seedThread(title);
    const text = `Main only ${randomUUID().slice(0, 8)}`;
    seedMessage(text);
    await page.goto(`/threads/${threadId}`);
    await waitForHydration(page);

    await expect(page.getByRole("heading", { name: title })).toBeVisible();
    await expect(page.getByText(text)).toBeHidden();

    await returnToMainChat(page);
    await expect(page).toHaveURL("/");
    await expect(page.getByText(text)).toBeVisible();
  });
});

for (const { sidebar, width } of [
  { sidebar: "expanded", width: 2080 },
  { sidebar: "collapsed", width: 1872 },
]) {
  test.describe(`Two chats with the sidebar ${sidebar}`, () => {
    test.use({ viewport: { width, height: 1080 } });

    test("shows main and the thread side by side at full width", async ({
      page,
    }) => {
      const title = `Split ${randomUUID().slice(0, 8)}`;
      const threadId = seedThread(title);
      const text = `Beside the thread ${randomUUID().slice(0, 8)}`;
      seedMessage(text);
      await page.goto(`/threads/${threadId}`);
      await waitForHydration(page);
      const collapse = page.getByRole("button", { name: "Collapse sidebar" });
      await (sidebar === "collapsed" ? collapse.click() : collapse.hover());

      await expect(page.getByRole("heading", { name: title })).toBeVisible();
      await expect(page.getByText(text)).toBeVisible();
      const chats = page.locator("[data-chat-sheets] > div");
      expect((await chats.first().boundingBox())?.width).toBeGreaterThanOrEqual(
        896,
      );
      expect((await chats.last().boundingBox())?.width).toBeGreaterThanOrEqual(
        896,
      );
    });
  });
}

test.describe("Chat menu item", () => {
  test.use({ viewport: { width: 1280, height: 800 } });

  test("shows unread messages on other pages until main was seen", async ({
    page,
  }) => {
    markEverythingRead();
    const text = `Unseen in main ${randomUUID().slice(0, 8)}`;
    seedMessage(text);
    await page.goto("/settings/general");
    await waitForHydration(page);
    const chat = page
      .getByRole("navigation", { name: "Main" })
      .getByRole("link", { name: /^Main chat/ });

    await expect(chat).toHaveAccessibleName(/Unread/);

    await chat.click();
    await expect(page.getByText(text)).toBeVisible();
    await page
      .getByRole("navigation", { name: "Main" })
      .getByRole("link", { name: "Settings" })
      .click();

    await expect(chat).toHaveAccessibleName("Main chat");
  });
});

test.describe("Chat threads on a small screen", () => {
  test.use({ viewport: { width: 400, height: 800 } });

  test("replaces the menu with a back button in a thread", async ({ page }) => {
    const title = `Small ${randomUUID().slice(0, 8)}`;
    const threadId = seedThread(title);
    await page.goto(`/threads/${threadId}`);
    await waitForHydration(page);

    await expect(page.getByRole("heading", { name: title })).toBeVisible();
    await expect(page.getByRole("button", { name: "Open menu" })).toBeHidden();
    await returnToMainChat(page);

    await expect(page).toHaveURL("/");
    await expect(page.getByRole("button", { name: "Open menu" })).toBeVisible();
  });
});

test.describe("Chat threads covering main", () => {
  test.use({ viewport: { width: 400, height: 800 } });

  test("keeps main unread while a thread covers it", async ({ page }) => {
    markEverythingRead();
    const threadId = seedThread(`Cover ${randomUUID().slice(0, 8)}`);
    const text = `Behind the thread ${randomUUID().slice(0, 8)}`;
    seedMessage(text);
    const mainReads: string[] = [];
    page.on("request", (request) => {
      if (
        request.url().includes("markThreadRead") &&
        (request.postData() ?? "").includes('"main"')
      ) {
        mainReads.push(request.url());
      }
    });
    await page.goto(`/threads/${threadId}`);
    await waitForHydration(page);
    const back = page.getByRole("link", {
      name: "Back to chat, unread messages",
    });

    await expect(back).toBeVisible();
    await expect(page.getByText(text)).toBeAttached();
    expect(mainReads).toEqual([]);
    await page.reload();
    await waitForHydration(page);
    await expect(back).toBeVisible();

    await back.click();
    await expect(page.getByText(text)).toBeVisible();
    await expect.poll(() => mainReads.length).toBeGreaterThan(0);
    await page.goto(`/threads/${threadId}`);
    await waitForHydration(page);
    await expect(
      page.getByRole("link", { name: "Close thread" }),
    ).toBeVisible();
  });
});

test.describe("Landscape phone sidebar", () => {
  test.use({ viewport: { width: 844, height: 390 }, hasTouch: true });

  test("keeps threads and page links reachable", async ({ page }) => {
    const prefix = `Plan ${randomUUID().slice(0, 8)}`;
    const ids = Array.from({ length: 12 }, (_, i) =>
      seedThread(`${prefix} ${i}`),
    );
    try {
      await page.goto("/");
      await waitForHydration(page);
      const nav = page.getByRole("navigation", { name: "Main" });
      const thread = nav.getByRole("link", {
        name: `${prefix} 0`,
        exact: true,
      });
      await thread.scrollIntoViewIfNeeded();
      await expect(thread).toBeInViewport({ ratio: 0.99 });
      await thread.tap();
      await expect(page).toHaveURL(`/threads/${ids[0]}`);
      await expect(
        page.getByRole("heading", { name: `${prefix} 0`, exact: true }),
      ).toBeVisible();
      await nav.getByRole("link", { name: "Settings", exact: true }).tap();
      await expect(page).toHaveURL("/settings/general");
    } finally {
      const database = openDatabase();
      try {
        const remove = database.prepare("delete from chat_thread where id = ?");
        for (const id of ids) remove.run(id);
      } finally {
        database.close();
      }
    }
  });
});

test.describe("Phone navigation", () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test("goes back to main from a thread without adding a step", async ({
    page,
  }) => {
    const title = `Back ${randomUUID().slice(0, 8)}`;
    const threadId = seedThread(title);
    await page.goto("/settings/general");
    await waitForHydration(page);
    await openNavigation(page);
    await page.getByRole("link", { name: title }).click();
    await expect(page).toHaveURL(`/threads/${threadId}`);
    await expect(page.getByRole("button", { name: "Open menu" })).toBeHidden();

    await page.goBack();
    await expect(page).toHaveURL("/");
    await page.goForward();
    await expect(page).toHaveURL(`/threads/${threadId}`);
    await returnToMainChat(page);
    await expect(page).toHaveURL("/");
    await expect(
      page.getByRole("heading", { name: "Main chat" }),
    ).toBeFocused();

    await page.goBack();
    await expect(page).toHaveURL("/settings/general");
  });

  test("returns to main after switching threads from the title", async ({
    page,
  }) => {
    const first = `First ${randomUUID().slice(0, 8)}`;
    const second = `Second ${randomUUID().slice(0, 8)}`;
    const firstId = seedThread(first);
    const secondId = seedThread(second);
    await page.goto("/");
    await waitForHydration(page);
    await openNavigation(page);
    await page.getByRole("link", { name: first }).click();
    await expect(page).toHaveURL(`/threads/${firstId}`);

    await page
      .getByRole("heading", { name: first })
      .getByRole("button")
      .click();
    await page
      .getByRole("dialog", { name: "Switch thread" })
      .getByRole("link", { name: second })
      .click();
    await expect(page).toHaveURL(`/threads/${secondId}`);
    await expect(page.getByRole("heading", { name: second })).toBeFocused();

    await page.goBack();
    await expect(page).toHaveURL("/");
  });

  test("keeps main unread while the browser covers it", async ({ page }) => {
    markEverythingRead();
    const text = `Behind the browser ${randomUUID().slice(0, 8)}`;
    seedMessage(text);
    const requests: string[] = [];
    page.on("request", (request) => {
      if (/markThreadRead|chat\/stream/.test(request.url())) {
        requests.push(request.url());
      }
    });
    await page.goto("/?browser=true");
    await waitForHydration(page);
    const back = page.getByRole("button", {
      name: "Main chat, unread messages",
    });
    await expect(back).toBeVisible();
    await expect(page.getByText(text)).toBeAttached();
    expect(requests).toEqual([]);

    await back.click();
    await expect(page.getByText(text)).toBeInViewport();
    await expect
      .poll(() => requests.filter((url) => url.includes("markThreadRead")))
      .not.toHaveLength(0);
  });

  test("returns from filtered files to the same position in a thread", async ({
    page,
  }) => {
    const title = `Travel notes ${randomUUID().slice(0, 8)}`;
    const id = seedThread(title);
    for (let i = 0; i < 24; i++)
      seedMessage(
        `Route ${String(i)}: ${"walk to the station. ".repeat(8)}`,
        id,
      );
    await page.goto(`/threads/${id}`);
    await waitForHydration(page);
    const messages = page.getByRole("region", { name: "Thread messages" });
    const anchor = messages.getByText(/^Route 12:/u);
    await page.evaluate(() => document.fonts.ready);
    await anchor.scrollIntoViewIfNeeded();
    await expect(anchor).toBeInViewport();
    const top = () =>
      anchor.evaluate((el) => Math.round(el.getBoundingClientRect().top));
    const before = await top();
    await page.getByRole("button", { name: "Thread actions" }).click();
    await page.getByRole("menuitem", { name: "Media, links and docs" }).click();
    await page.getByRole("tab", { name: "Docs" }).click();
    await page.getByRole("button", { name: "Look in all threads" }).click();
    await expect(page).toHaveURL(/scope=all/u);
    await page
      .getByRole("link", { name: /^(Close media|Back to chat)/u })
      .click();
    await expect(page).toHaveURL(`/threads/${id}`);
    await expect(page.getByRole("heading", { name: title })).toBeFocused();
    await expect.poll(top).toBeCloseTo(before, 0);
  });

  test("returns the focus after search and rename", async ({ page }) => {
    const threadId = seedThread(`Actions ${randomUUID().slice(0, 8)}`);
    await page.goto(`/threads/${threadId}`);
    await waitForHydration(page);
    const actions = page.getByRole("button", { name: "Thread actions" });

    await actions.click();
    await page.getByRole("menuitem", { name: "Search in this thread" }).click();
    await expect(
      page.getByRole("searchbox", { name: "Search in this thread" }),
    ).toBeFocused();
    await page.getByRole("button", { name: "Close search" }).click();
    await expect(actions).toBeFocused();

    await actions.click();
    await page.getByRole("menuitem", { name: "Rename" }).click();
    await expect(
      page.getByRole("textbox", { name: "Thread title" }),
    ).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(actions).toBeFocused();
  });

  test("keeps a long title inside the screen", async ({ page }) => {
    const title = `Renew the passport and check ${"the photo format ".repeat(3)}${randomUUID().slice(0, 8)}`;
    const threadId = seedThread(title);
    await page.goto(`/threads/${threadId}`);
    await waitForHydration(page);
    await page
      .getByRole("heading", { name: title })
      .getByRole("button")
      .click();
    await expect(
      page.getByRole("dialog", { name: "Switch thread" }),
    ).toBeVisible();

    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBeLessThanOrEqual(390);
  });
});

test.describe("Going back on a phone", () => {
  test.use({ viewport: { width: 390, height: 844 } });

  for (const way of ["arrow", "system Back"]) {
    test(`goes to main from a thread in the sidebar with the ${way}`, async ({
      page,
    }) => {
      const title = `Listed ${randomUUID().slice(0, 8)}`;
      seedThread(title);
      await page.goto("/settings/general");
      await waitForHydration(page);
      await openNavigation(page);
      await page.getByRole("link", { name: /^Main chat/ }).click();
      await expect(page).toHaveURL("/");
      const list = await openThreadList(page);
      await list.getByRole("link", { name: title }).click();
      await expect(page.getByRole("heading", { name: title })).toBeVisible();

      await (way === "arrow" ? returnToMainChat(page) : page.goBack());
      await expect(page).toHaveURL("/");
      await expect(
        page.getByRole("button", { name: "Open menu" }),
      ).toBeVisible();

      await page.goBack();
      await expect(page).toHaveURL("/settings/general");
    });
  }

  for (const way of ["arrow", "system Back"]) {
    test(`passes over the browser after a notification with the ${way}`, async ({
      page,
    }) => {
      const title = `Tapped ${randomUUID().slice(0, 8)}`;
      const messageId = seedMessage(`Reply in ${title}`, seedThread(title));
      await page.goto("/");
      await waitForHydration(page);
      await openNavigation(page);
      await page.getByRole("link", { name: "Browser" }).click();
      await expect(page).toHaveURL("/?browser=true");
      await page.evaluate((url) => {
        navigator.serviceWorker.dispatchEvent(
          new MessageEvent("message", { data: { type: "openMessage", url } }),
        );
      }, `/?message=${messageId}`);
      await expect(page.getByRole("heading", { name: title })).toBeVisible();
      await expect(page).toHaveURL(/\/threads\/[0-9a-f-]{36}$/);

      await (way === "arrow" ? returnToMainChat(page) : page.goBack());
      await expect(page).toHaveURL("/");
      await expect(page.getByRole("region", { name: "Browser" })).toBeHidden();
    });
  }
});

test.describe("Collapsed sidebar", () => {
  test.use({ viewport: { width: 1280, height: 800 } });

  test("stays collapsed after a reload and switches threads from the title", async ({
    page,
  }) => {
    const title = `Rail ${randomUUID().slice(0, 8)}`;
    const threadId = seedThread(title);
    await page.goto("/");
    await waitForHydration(page);
    await page.getByRole("button", { name: "Collapse sidebar" }).click();
    await expect(
      page.getByRole("button", { name: "Expand sidebar" }),
    ).toBeFocused();
    await page.reload();
    await waitForHydration(page);
    await expect(
      page.getByRole("button", { name: "Expand sidebar" }),
    ).toBeVisible();

    await page
      .getByRole("heading", { name: "Main chat" })
      .getByRole("button")
      .click();
    await page
      .getByRole("dialog", { name: "Switch thread" })
      .getByRole("link", { name: title })
      .click();
    await expect(page).toHaveURL(`/threads/${threadId}`);

    await page.getByRole("button", { name: "Expand sidebar" }).click();
    await expect(
      page.getByRole("button", { name: "Collapse sidebar" }),
    ).toBeFocused();
  });
});
