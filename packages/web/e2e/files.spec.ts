import { randomUUID } from "node:crypto";

import test from "@playwright/test";

import { chatFileInput } from "./helpers/chat";
import { signedOut } from "./helpers/passkey";
import { waitForHydration } from "./helpers/waitForHydration";
import { SERVER_URL } from "./serverEnv";

const expect = test.expect;

const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
  "base64",
);

test.describe("Files in the chat", () => {
  test("sends an image and a file and shows them in the thread", async ({
    page,
    browser,
  }) => {
    const tag = randomUUID().slice(0, 8);
    const imageName = `dot-${tag}.png`;
    const fileName = `notes-${tag}.txt`;
    await page.goto("/");
    await waitForHydration(page);

    await chatFileInput(page).setInputFiles([
      { name: imageName, mimeType: "image/png", buffer: PNG },
      {
        name: fileName,
        mimeType: "text/plain",
        buffer: Buffer.from("hello from the test"),
      },
    ]);
    const attached = page.getByRole("list", { name: "Attached files" });
    await expect(attached.getByTitle(imageName)).toBeVisible();
    await expect(attached.getByTitle(fileName)).toBeVisible();
    await page.getByRole("textbox", { name: "Message" }).fill(`Files ${tag}`);
    await page.getByRole("button", { name: "Send" }).click();

    const thread = page.getByRole("region", { name: "Messages" });
    const image = thread.getByRole("img", { name: imageName });
    await expect(image).toBeVisible();
    await expect
      .poll(() =>
        image.evaluate((element: HTMLImageElement) => element.naturalWidth),
      )
      .toBe(1);
    const link = thread.getByRole("link", { name: new RegExp(fileName) });
    await expect(link).toContainText("19 bytes");
    await expect(attached).toBeHidden();

    const href = await link.getAttribute("href");
    expect(href).toMatch(/^\/api\/files\//);
    await link.click();
    const viewer = page.getByRole("dialog", { name: "Media viewer" });
    await expect(viewer.locator("pre")).toHaveText("hello from the test");
    const download = page.waitForEvent("download");
    await viewer.getByRole("link", { name: "Download", exact: true }).click();
    const saved = await (await download).createReadStream();
    const chunks: Buffer[] = [];
    for await (const chunk of saved) chunks.push(chunk as Buffer);
    expect(Buffer.concat(chunks).toString()).toBe("hello from the test");

    const anonymous = await browser.newContext({
      storageState: signedOut,
      baseURL: SERVER_URL,
    });
    try {
      const response = await anonymous.request.get(href ?? "");
      expect(response.status()).toBe(401);
    } finally {
      await anonymous.close();
    }
  });
});
