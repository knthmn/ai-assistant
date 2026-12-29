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

test("keeps the draft and a single notice while messages load, fail and recover", async ({
  page,
}) => {
  const release = Promise.withResolvers<undefined>();
  await page.route("**/api/rpc/chat/list", async (route) => {
    await release.promise;
    await route.abort();
  });
  await page.goto("/");
  await waitForHydration(page);
  const field = page.getByRole("textbox", { name: "Message", exact: true });
  const send = page.getByRole("button", { name: "Send", exact: true });
  await field.fill("Draft");
  await expect(
    page.getByText("Loading messages…", { exact: true }),
  ).toHaveCount(1);
  await expect(send).toBeDisabled();
  release.resolve(undefined);
  await expect(
    page.getByText("Could not load the messages.", { exact: true }),
  ).toHaveCount(1);
  await field.fill("Still writing");
  await expect(send).toBeDisabled();
  await page.unroute("**/api/rpc/chat/list");
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(send).toBeEnabled();
  await expect(field).toHaveValue("Still writing");
});

test("reveals only clipped file names and returns focus after dismissal", async ({
  page,
}) => {
  await page.goto("/");
  await waitForHydration(page);
  const name =
    "floor-plan-with-details-on-the-heating-and-plumbing-on-the-top-floor.geojson";
  await page.locator("input[type=file]:not([capture])").setInputFiles(
    ["a.txt", name].map((file) => ({
      name: file,
      mimeType: "text/plain",
      buffer: Buffer.from("text"),
    })),
  );
  await expect(
    page.getByRole("button", { name: "a.txt", exact: true }),
  ).toHaveCount(0);
  const show = page.getByRole("button", { name, exact: true });
  await show.click();
  const popup = page.getByRole("dialog", { name, exact: true });
  await expect(popup).toHaveText(name);
  await expect(popup).toBeInViewport({ ratio: 1 });
  await page.keyboard.press("Escape");
  await expect(show).toBeFocused();
  await expect(popup).toBeHidden();
});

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
    await expect(attached.getByTitle(name)).toBeVisible();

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
      page.getByRole("list", { name: "Attached files" }).getByTitle(name),
    ).toBeVisible();
  });
});
