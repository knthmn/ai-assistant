import { randomUUID } from "node:crypto";

import test from "@playwright/test";

import { scanForA11yViolations, summarizeViolations } from "./helpers/a11y";
import { chatFileInput } from "./helpers/chat";
import { waitForHydration } from "./helpers/waitForHydration";

const expect = test.expect;

const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAGAAAABACAIAAABqVuVZAAAAaUlEQVR42u3QMQ0AAAgDsElEDhKRhQNujiZV0EwXhygQJEiQIEGCBAlCkCBBggQJEiQIQYIECRIkSJAgBAkSJEiQIEGCBCFIkCBBggQJEoQgQYIECRIkSBCCBAkSJEiQIEGCECRIkKB/Fu3Wgiylv20/AAAAAElFTkSuQmCC",
  "base64",
);

test.describe("Media, links and docs", () => {
  test("lists a sent file and link, and shows the message in the chat", async ({
    page,
  }) => {
    const tag = `t${randomUUID().slice(0, 8)}`;
    const image = `photo-${tag}.png`;
    const doc = `notes-${tag}.txt`;
    const url = `https://example.com/${tag}`;
    await page.goto("/");
    await waitForHydration(page);

    await chatFileInput(page).setInputFiles([
      { name: image, mimeType: "image/png", buffer: PNG },
      { name: doc, mimeType: "text/plain", buffer: Buffer.from("Notes") },
    ]);
    await page
      .getByRole("textbox", { name: "Message" })
      .fill(`Files and [the page](${url})`);
    await page.getByRole("button", { name: "Send" }).click();
    const thread = page.getByRole("region", { name: "Messages" });
    await expect(thread.getByRole("img", { name: image })).toBeVisible();

    await page.getByRole("button", { name: "Chat actions" }).click();
    await page.getByRole("menuitem", { name: "Media, links and docs" }).click();
    await expect(
      page.getByRole("heading", { name: "Media, links and docs" }),
    ).toBeFocused();
    await page
      .getByRole("searchbox", { name: "Search files and links" })
      .fill(tag);
    await expect(page).toHaveURL(new RegExp(`q=${tag}`, "u"));

    const panel = page.getByRole("tabpanel");
    const tile = panel.getByRole("button", {
      name: `Image: ${image}`,
      exact: false,
    });
    await expect(tile).toBeVisible();
    expect(summarizeViolations(await scanForA11yViolations(page))).toEqual([]);

    await tile.click();
    const viewer = page.getByRole("dialog", { name: "Media viewer" });
    await expect(viewer.getByTitle(image, { exact: true })).toBeVisible();
    await expect(viewer.getByRole("status")).toHaveText(`${image}, 1 of 1`);
    await page.keyboard.press("Escape");
    await expect(viewer).toBeHidden();
    await expect(tile).toBeFocused();

    await page.getByRole("tab", { name: "Docs" }).click();
    await expect(panel.getByRole("button", { name: doc })).toBeVisible();

    await page.getByRole("tab", { name: "Links" }).click();
    const linkName = { name: /the page.*opens in a new tab/u };
    await expect(panel.getByRole("link", linkName)).toHaveAttribute(
      "href",
      url,
    );
    const row = panel
      .getByRole("listitem")
      .filter({ has: page.getByRole("link", linkName) });
    const show = row.getByRole("link", { name: "Show in chat" });
    const messageId = new URL(
      (await show.getAttribute("href")) ?? "",
      page.url(),
    ).searchParams.get("message");
    expect(messageId).not.toBeNull();

    await show.click();
    await expect(
      page.locator(`[data-message-id="${messageId ?? ""}"]`),
    ).toBeFocused();
    await expect(page).toHaveURL("/");
  });
});
