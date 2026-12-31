import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";

import test from "@playwright/test";
import { v7 } from "uuid";

import { getPaths } from "../src/server/paths.ts";
import { scanForA11yViolations, summarizeViolations } from "./helpers/a11y";
import { waitForHydration } from "./helpers/waitForHydration";
import { DATA_DIR_FILE } from "./serverEnv.ts";

const expect = test.expect;

function seedThread(title: string) {
  const dataDir = readFileSync(DATA_DIR_FILE, "utf8");
  const database = new DatabaseSync(getPaths(dataDir).appDatabaseFile);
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

test.describe("Live status", () => {
  const chats = [
    { chat: "main", open: () => "/" },
    {
      chat: "thread",
      open: () => `/threads/${seedThread(`Idle ${randomUUID().slice(0, 8)}`)}`,
    },
  ];
  for (const { chat, open } of chats) {
    test(`says that an idle ${chat} chat is not connected, and recovers`, async ({
      page,
      context,
    }) => {
      const connected = page.waitForResponse((response) =>
        response.url().includes("/chat/stream"),
      );
      await page.goto(open());
      await waitForHydration(page);
      await connected;
      const lost = page
        .getByText(/^Not connected\. Last updated/)
        .filter({ visible: true });
      await expect(lost).toHaveCount(0);

      await context.setOffline(true);
      await expect(lost).toBeVisible();
      await expect(
        page.getByRole("button", { name: "Try again" }),
      ).toBeVisible();
      expect(summarizeViolations(await scanForA11yViolations(page))).toEqual(
        [],
      );

      await context.setOffline(false);
      await expect(lost).toHaveCount(0);
    });
  }

  test("announces a lost connection once with main and a thread side by side", async ({
    page,
    context,
  }) => {
    await page.setViewportSize({ width: 2200, height: 900 });
    const connected = page.waitForResponse((response) =>
      response.url().includes("/chat/stream"),
    );
    await page.goto(`/threads/${seedThread("Side by side")}`);
    await waitForHydration(page);
    await connected;
    await context.setOffline(true);

    await expect(page.getByRole("button", { name: "Try again" })).toHaveCount(
      2,
    );
    await expect(
      page.getByRole("alert").filter({ hasText: "Not connected" }),
    ).toHaveCount(1);
    await context.setOffline(false);
  });
});
