import test from "@playwright/test";

import { resetModels } from "./helpers/models";
import { waitForHydration } from "./helpers/waitForHydration";

const expect = test.expect;

test.describe("Model settings", () => {
  test.beforeEach(async ({ page }) => {
    for (const provider of ["groq", "cerebras"]) {
      const response = await page.request.post(
        "/api/rpc/models/removeProvider",
        {
          headers: { "x-csrf-token": "orpc" },
          data: { json: { provider }, meta: [] },
        },
      );
      expect(response.status()).toBe(200);
    }
    await resetModels(page);
  });

  test("adds providers, chooses models and deletes a provider", async ({
    page,
  }) => {
    const key = "e2e-groq-secret";
    const model = "GPT OSS 120B";
    const notice = page.getByRole("link", {
      name: "Choose model",
    });

    await page.goto("/");
    await waitForHydration(page);
    await expect(notice).toBeVisible();
    await notice.click();
    await expect(page).toHaveURL("/settings/models");
    await waitForHydration(page);

    for (const [name, value] of [
      ["Groq", key],
      ["Cerebras", "e2e-cerebras-secret"],
    ] as const) {
      await page.getByRole("button", { name: "Add provider" }).click();
      const dialog = page.getByRole("dialog", { name: "Add provider" });
      await dialog.getByRole("combobox", { name: "Provider" }).click();
      await page.getByRole("option", { name, exact: true }).click();
      await dialog.getByLabel(`${name} API key`).fill(value);
      await dialog.getByRole("button", { name: "Add provider" }).click();
      await expect(dialog).toBeHidden();
      await expect(
        page.getByRole("button", { name: `Edit ${name}` }),
      ).toBeVisible();
    }

    const primaryButton = page.getByRole("button", {
      name: /^Medium Primary /,
    });
    await primaryButton.click();
    const primary = page.getByRole("dialog", {
      name: "Model for Medium",
    });
    await primary.getByRole("button", { name: "Show providers" }).click();
    await page.getByRole("option", { name: "Groq", exact: true }).click();
    await primary.getByLabel("Search models").fill("120B");
    await page.getByRole("radio", { name: model }).first().click();
    await primary.getByRole("button", { name: "Save" }).click();
    await expect(primary).toBeHidden();
    await expect(primaryButton).toHaveAccessibleName(
      new RegExp(`^Medium Primary ${model} · `),
    );

    await page.getByRole("button", { name: "Medium Fallback None" }).click();
    const fallback = page.getByRole("dialog", {
      name: "Fallback for Medium",
    });
    await fallback.getByRole("button", { name: "Show providers" }).click();
    await page.getByRole("option", { name: "Cerebras", exact: true }).click();
    await page.getByRole("radio", { name: /Qwen3.8 27B/ }).click();
    await fallback.getByRole("button", { name: "Save" }).click();
    await expect(fallback).toBeHidden();
    await expect(
      page.getByRole("button", { name: /^Medium Fallback Qwen3.8 27B/ }),
    ).toBeVisible();

    const response = await page.request.post("/api/rpc/models/get", {
      headers: { "x-csrf-token": "orpc" },
      data: { json: null, meta: [] },
    });
    expect(response.status()).toBe(200);
    expect(await response.text()).not.toContain(key);

    await page.reload();
    await waitForHydration(page);
    await expect(primaryButton).toHaveAccessibleName(
      new RegExp(`^Medium Primary ${model} · `),
    );

    await page.goto("/");
    await waitForHydration(page);
    await expect(page.getByRole("textbox").first()).toBeVisible();
    await expect(notice).toHaveCount(0);

    await page.goto("/settings/models");
    await waitForHydration(page);
    await page.getByRole("button", { name: "Edit Groq" }).click();
    const dialog = page.getByRole("dialog", { name: "Groq" });
    await dialog.getByRole("button", { name: "Delete provider" }).click();
    await expect(
      page.getByRole("alertdialog", { name: "Delete Groq?" }),
    ).toContainText("Assistant");
    await page
      .getByRole("alertdialog", { name: "Delete Groq?" })
      .getByRole("button", { name: "Delete" })
      .click();
    await expect(page.getByRole("button", { name: "Edit Groq" })).toHaveCount(
      0,
    );
    await expect(
      page.getByText(/The assistant can use Qwen3.8 27B.*instead/),
    ).toBeVisible();
    await page.goto("/");
    await waitForHydration(page);
    await expect(notice).toHaveCount(0);
  });
});
