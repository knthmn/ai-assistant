import { randomUUID } from "node:crypto";

import test from "@playwright/test";

import { scanForA11yViolations, summarizeViolations } from "./helpers/a11y";
import { seedLinkPreview } from "./helpers/linkPreviewSeed";
import { signedOut } from "./helpers/passkey";
import { waitForHydration } from "./helpers/waitForHydration";
import { SERVER_URL } from "./serverEnv";

const expect = test.expect;

test.describe("Link previews", () => {
  test("shows a stored preview as a card in the chat and in the Links tab", async ({
    page,
    browser,
  }) => {
    const tag = randomUUID().slice(0, 8);
    const url = `https://example.com/article-${tag}`;
    const title = `Article ${tag}`;
    await page.goto("/");
    await waitForHydration(page);

    await page
      .getByRole("textbox", { name: "Message" })
      .fill(`Read this: ${url}`);
    await page.getByRole("button", { name: "Send" }).click();
    const thread = page.getByRole("region", { name: "Messages" });
    const bubble = thread
      .getByRole("article")
      .filter({ hasText: `Read this: ${url}` });
    await expect(bubble).toBeVisible();
    await expect(bubble).toHaveAttribute("data-message-id", /.+/u);
    await expect(bubble.locator("[data-link-preview]")).toHaveCount(0);

    const previewId = await seedLinkPreview(url, {
      title,
      description: "A short summary of the article.",
      siteName: "Example News",
    });
    await page.reload();
    await waitForHydration(page);

    const card = thread.getByRole("link", { name: new RegExp(title, "u") });
    await expect(card).toHaveAttribute("href", url);
    await expect(card).toContainText("Example News, example.com");
    await expect(card).toContainText("A short summary of the article.");
    const image = card.locator("img");
    await expect(image).toHaveAttribute(
      "src",
      `/api/link-previews/${previewId}/image`,
    );
    await expect
      .poll(() =>
        image.evaluate((element: HTMLImageElement) => element.naturalWidth),
      )
      .toBe(1200);
    expect(summarizeViolations(await scanForA11yViolations(page))).toEqual([]);

    const anonymous = await browser.newContext({ storageState: signedOut });
    try {
      const response = await anonymous.request.get(
        `${SERVER_URL}/api/link-previews/${previewId}/image`,
      );
      expect(response.status()).toBe(401);
    } finally {
      await anonymous.close();
    }

    await page.getByRole("button", { name: "Chat actions" }).click();
    await page.getByRole("menuitem", { name: "Media, links and docs" }).click();
    await page.getByRole("tab", { name: "Links" }).click();
    const row = page.getByRole("tabpanel").getByRole("link", {
      name: new RegExp(`${title}.*opens in a new tab`, "u"),
    });
    await expect(row).toHaveAttribute("href", url);
    await expect(row.locator("img")).toHaveAttribute(
      "src",
      `/api/link-previews/${previewId}/image`,
    );
    await expect(row).toContainText("A short summary of the article.");
  });
});
