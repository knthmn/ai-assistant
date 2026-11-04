import { randomUUID } from "node:crypto";

import test from "@playwright/test";
import sharp from "sharp";

import { chatFileInput } from "./helpers/chat";
import { signedOut } from "./helpers/passkey";
import { waitForHydration } from "./helpers/waitForHydration";
import { SERVER_URL } from "./serverEnv";

const expect = test.expect;

test.describe("Attachment thumbnails", () => {
  test("shows a sent image through its thumbnail at its reserved size", async ({
    page,
    browser,
  }) => {
    const tag = randomUUID().slice(0, 8);
    const name = `wide-${tag}.png`;
    const photo = await sharp({
      create: { width: 1600, height: 800, channels: 3, background: "#4080c0" },
    })
      .png()
      .toBuffer();
    await page.goto("/");
    await waitForHydration(page);

    await chatFileInput(page).setInputFiles([
      { name, mimeType: "image/png", buffer: photo },
    ]);
    await page.getByRole("textbox", { name: "Message" }).fill(`Photo ${tag}`);
    await page.getByRole("button", { name: "Send" }).click();

    const image = page
      .getByRole("region", { name: "Messages" })
      .getByRole("img", { name });
    await expect(image).toHaveAttribute("src", /\/thumbnail$/);
    await expect(image).toHaveAttribute("width", "1600");
    await expect(image).toHaveAttribute("height", "800");
    await expect
      .poll(() =>
        image.evaluate((element: HTMLImageElement) => element.naturalWidth),
      )
      .toBe(640);

    const src = (await image.getAttribute("src")) ?? "";
    const response = await page.request.get(src);
    expect(response.headers()).toMatchObject({
      "content-type": "image/webp",
      "cache-control": "private, max-age=31536000, immutable",
      "x-content-type-options": "nosniff",
    });

    await image.click();
    const viewer = page.getByRole("dialog", { name: "Media viewer" });
    const original = src.replace(/\/thumbnail$/, "");
    await expect(viewer.locator(`img[src="${original}"]`)).toBeVisible();
    await expect(viewer.locator(`img[src="${src}"]`)).toHaveCount(0);
    await page.keyboard.press("Escape");
    await expect(viewer).toBeHidden();

    const anonymous = await browser.newContext({
      storageState: signedOut,
      baseURL: SERVER_URL,
    });
    try {
      expect((await anonymous.request.get(src)).status()).toBe(401);
    } finally {
      await anonymous.close();
    }
  });
});
