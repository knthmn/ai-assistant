import process from "node:process";

import test, { type Page } from "@playwright/test";

const expect = test.expect;

test.skip(
  process.env["CI"] !== "true",
  "The development server has no UI to cache",
);

async function openAndSaveUi(page: Page) {
  await page.goto("/");
  await expect(page.getByRole("textbox", { name: "Message" })).toBeVisible();
  await expect
    .poll(
      () =>
        page.evaluate(
          async () => (await window.caches.match("/")) !== undefined,
        ),
      { timeout: 30_000 },
    )
    .toBe(true);
}

test.describe("Cached UI", () => {
  test("opens without the server and continues signed in", async ({
    page,
    context,
  }) => {
    await openAndSaveUi(page);

    await context.setOffline(true);
    await page.goto("/settings/general");

    await expect(
      page.getByRole("heading", { name: "Can’t reach the server" }),
    ).toBeVisible();
    await expect(page).toHaveURL("/settings/general");

    await page.getByRole("button", { name: "Try again" }).click();
    await expect(page.getByRole("alert")).toHaveText("Still no answer.");

    await context.setOffline(false);
    await page.getByRole("button", { name: "Try again" }).click();

    await expect(page.getByRole("button", { name: "Sign out" })).toBeVisible();
  });

  test("keeps an unsent draft over an offline start", async ({
    page,
    context,
  }) => {
    await openAndSaveUi(page);
    const draft = `Offline draft ${test.info().project.name}`;
    await page.getByRole("textbox", { name: "Message" }).fill(draft);

    await context.setOffline(true);
    await page.reload();
    await expect(
      page.getByRole("heading", { name: "Can’t reach the server" }),
    ).toBeVisible();
    await context.setOffline(false);
    await page.getByRole("button", { name: "Try again" }).click();

    await expect(page.getByRole("textbox", { name: "Message" })).toHaveValue(
      draft,
    );
  });
});
