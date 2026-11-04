import { randomUUID } from "node:crypto";

import test from "@playwright/test";

import { waitForHydration } from "./helpers/waitForHydration";

const expect = test.expect;

const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
  "base64",
);

const DESKTOP = { width: 1280, height: 720 };
const PHONE = { width: 393, height: 727 };

test.describe("Pasting in the composer", () => {
  test("attaches pasted files and keeps pasted text as text", async ({
    page,
  }) => {
    const name = `pasted-${randomUUID().slice(0, 8)}.png`;
    await page.goto("/");
    await waitForHydration(page);
    const textbox = page.getByRole("textbox", { name: "Message" });

    await textbox.focus();
    await textbox.evaluate(
      (element, { fileName, bytes }) => {
        const data = new DataTransfer();
        data.items.add(
          new File([new Uint8Array(bytes)], fileName, { type: "image/png" }),
        );
        element.dispatchEvent(
          new ClipboardEvent("paste", {
            clipboardData: data,
            bubbles: true,
            cancelable: true,
          }),
        );
      },
      { fileName: name, bytes: [...PNG] },
    );
    const attached = page.getByRole("list", { name: "Attached files" });
    await expect(attached.getByText(name)).toBeVisible();

    await textbox.evaluate((element) => {
      const data = new DataTransfer();
      data.setData("text/plain", "Hello");
      element.dispatchEvent(
        new ClipboardEvent("paste", {
          clipboardData: data,
          bubbles: true,
          cancelable: true,
        }),
      );
    });
    await expect(attached.getByRole("listitem")).toHaveCount(1);

    await attached.getByRole("button", { name: `Remove ${name}` }).click();
    await expect(attached).toBeHidden();
  });
});

test.describe("Attach button on desktop", () => {
  test.use({ hasTouch: false, isMobile: false, viewport: DESKTOP });

  test("opens the file picker directly", async ({ page }) => {
    await page.goto("/");
    await waitForHydration(page);

    const chooser = page.waitForEvent("filechooser");
    await page.getByRole("button", { name: "Attach files" }).click();

    expect((await chooser).isMultiple()).toBe(true);
    await expect(page.getByRole("menu")).toBeHidden();
  });
});

test.describe("Attach button on touch screens", () => {
  test.use({ hasTouch: true, isMobile: true, viewport: PHONE });

  test("offers upload and camera", async ({ page }) => {
    await page.goto("/");
    await waitForHydration(page);

    await page.getByRole("button", { name: "Attach files" }).click();
    const menu = page.getByRole("menu");
    await expect(
      menu.getByRole("menuitem", { name: "Upload file" }),
    ).toBeVisible();
    const chooser = page.waitForEvent("filechooser");
    await menu.getByRole("menuitem", { name: "Take photo" }).click();
    const photoChooser = await chooser;
    expect(photoChooser.isMultiple()).toBe(false);
    await expect(
      page.locator('input[type=file][accept="image/*"][capture=environment]'),
    ).toHaveCount(1);
    const name = `camera-${randomUUID().slice(0, 8)}.png`;
    await photoChooser.setFiles([{ name, mimeType: "image/png", buffer: PNG }]);
    await expect(
      page.getByRole("list", { name: "Attached files" }).getByText(name),
    ).toBeVisible();
  });
});
