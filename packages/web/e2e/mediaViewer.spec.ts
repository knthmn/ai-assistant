import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";

import test from "@playwright/test";

import { getPaths } from "../src/server/paths.ts";
import { scanForA11yViolations, summarizeViolations } from "./helpers/a11y";
import { chatFileInput } from "./helpers/chat";
import { waitForHydration } from "./helpers/waitForHydration";
import { DATA_DIR_FILE } from "./serverEnv.ts";

const expect = test.expect;

const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAGAAAABACAIAAABqVuVZAAAAaUlEQVR42u3QMQ0AAAgDsElEDhKRhQNujiZV0EwXhygQJEiQIEGCBAlCkCBBggQJEiQIQYIECRIkSJAgBAkSJEiQIEGCBCFIkCBBggQJEoQgQYIECRIkSBCCBAkSJEiQIEGCECRIkKB/Fu3Wgiylv20/AAAAAElFTkSuQmCC",
  "base64",
);

test.describe("Media viewer", () => {
  test("opens an image, steps to the next one, closes with back and downloads", async ({
    page,
  }) => {
    const tag = randomUUID().slice(0, 8);
    const first = `first-${tag}.png`;
    const second = `second-${tag}.png`;
    await page.goto("/");
    await waitForHydration(page);

    await chatFileInput(page).setInputFiles([
      { name: first, mimeType: "image/png", buffer: PNG },
      { name: second, mimeType: "image/png", buffer: PNG },
    ]);
    await page.getByRole("textbox", { name: "Message" }).fill(`Photos ${tag}`);
    await page.getByRole("button", { name: "Send" }).click();

    const thread = page.getByRole("region", { name: "Messages" });
    const source = thread
      .locator("[data-message-id]")
      .filter({ hasText: `Photos ${tag}` });
    await expect(source).toBeVisible();
    const db = new DatabaseSync(
      getPaths(readFileSync(DATA_DIR_FILE, "utf8")).appDatabaseFile,
    );
    try {
      expect(
        db
          .prepare(
            "update attachment set width = null, height = null where name = ?",
          )
          .run(first).changes,
      ).toBe(1);
    } finally {
      db.close();
    }
    await thread.getByRole("img", { name: first }).click();

    const viewer = page.getByRole("dialog", { name: "Media viewer" });
    await expect(viewer).toBeVisible();
    await expect(viewer.getByTitle(first, { exact: true })).toBeVisible();
    await expect(viewer.getByText(`Photos ${tag}`)).toBeVisible();
    await expect(page).toHaveURL(/[?&]media=/);
    expect(summarizeViolations(await scanForA11yViolations(page))).toEqual([]);

    await viewer.getByRole("button", { name: "Zoom in" }).click();
    await expect(viewer.getByText("200%", { exact: true })).toBeVisible();
    await viewer.getByRole("button", { name: "Next file" }).click();
    await expect(viewer.getByTitle(second, { exact: true })).toBeVisible();
    await expect(
      viewer.getByRole("button", { name: "Next file" }),
    ).toBeFocused();

    await page.goBack();
    await expect(viewer).toBeHidden();
    await expect(page).not.toHaveURL(/media=/);
    await expect(thread.getByRole("img", { name: second })).toBeVisible();
    await expect(thread.getByRole("link", { name: first })).toBeFocused();

    await thread.getByRole("img", { name: second }).click();
    await expect(viewer.getByTitle(second, { exact: true })).toBeVisible();
    const download = page.waitForEvent("download");
    await viewer.getByRole("link", { name: "Download" }).click();
    expect((await download).suggestedFilename()).toBe(second);

    await page.keyboard.press("Escape");
    await expect(viewer).toBeHidden();
    await expect(page).not.toHaveURL(/media=/);

    await thread.getByRole("img", { name: first }).click();
    await viewer.getByText(`Photos ${tag}`).click();
    await viewer.getByRole("link", { name: "Read all in chat" }).click();
    await expect(viewer).toBeHidden();
    await expect(source).toBeFocused();
  });
});
