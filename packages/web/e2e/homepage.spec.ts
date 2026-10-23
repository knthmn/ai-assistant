import test from "@playwright/test";

const expect = test.expect;

test.describe("Home page", () => {
  test("renders", async ({ page }) => {
    await page.goto("http://localhost:3000");
    await expect(page).toHaveTitle("Chat · AI Assistant");
    await expect(page.getByRole("textbox", { name: "Message" })).toBeVisible();
  });
});
