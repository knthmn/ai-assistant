import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

import test from "@playwright/test";
import { v7 } from "uuid";

import { getPaths } from "../src/server/paths.ts";
import { waitForHydration } from "./helpers/waitForHydration";
import { DATA_DIR_FILE } from "./serverEnv.ts";

const expect = test.expect;

const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
  "base64",
);

function seedMessageWithImage(text: string, imageName: string) {
  const paths = getPaths(readFileSync(DATA_DIR_FILE, "utf8"));
  const database = new DatabaseSync(paths.appDatabaseFile);
  try {
    const messageId = v7();
    const attachmentId = v7();
    const now = Date.now();
    database
      .prepare(
        "insert into message (id, author, level, text, created_at) values (?, 'assistant', 'normal', ?, ?)",
      )
      .run(messageId, text, now);
    database
      .prepare(
        "insert into attachment (id, message_id, position, name, media_type, size, created_at) values (?, ?, 0, ?, 'image/png', ?, ?)",
      )
      .run(attachmentId, messageId, imageName, PNG.length, now);
    const directory = join(paths.uploads, attachmentId);
    mkdirSync(directory, { recursive: true });
    writeFileSync(join(directory, imageName), PNG);
    return { messageId, attachmentId };
  } finally {
    database.close();
  }
}

test("shows math and an attached image in the text of a message", async ({
  page,
}) => {
  const imageName = `dot-${v7()}.png`;
  const { messageId, attachmentId } = seedMessageWithImage(
    `Area $$\\pi r^2$$ and the dot ![Dot](${imageName}) here.`,
    imageName,
  );

  await page.goto("/");
  await waitForHydration(page);

  const message = page.locator(`[data-markdown-id="${messageId}"]`);
  await expect(message.locator(".katex")).toBeVisible();
  const image = message.getByRole("img", { name: "Dot" });
  await expect(image).toHaveAttribute(
    "src",
    `/api/files/${attachmentId}/thumbnail`,
  );
  await expect
    .poll(() =>
      image.evaluate((element: HTMLImageElement) => element.naturalWidth),
    )
    .toBeGreaterThan(0);
  await expect(
    page.locator("article").filter({ has: message }).getByRole("img"),
  ).toHaveCount(1);
});
