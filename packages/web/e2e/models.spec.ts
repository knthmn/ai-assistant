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
    const model = "Llama 3.3 70B";
    const notice = page.getByRole("link", {
      name: "Choose a model in Settings",
    });

    await page.goto("/");
    await waitForHydration(page);
    await expect(notice).toBeVisible();
    await notice.click();
    await expect(page).toHaveURL("/settings/general");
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
      name: "Primary model of the medium tier",
    });
    await primary.getByRole("combobox", { name: "Provider" }).click();
    await page.getByRole("option", { name: "Groq", exact: true }).click();
    await primary.getByLabel("Model", { exact: true }).fill("70B");
    await page.getByRole("option", { name: model }).first().click();
    await primary.getByRole("button", { name: "Save" }).click();
    await expect(primary).toBeHidden();
    await expect(primaryButton).toHaveAccessibleName(
      new RegExp(`^Medium Primary ${model} · `),
    );

    await page
      .getByRole("button", { name: "Medium Fallback No fallback" })
      .click();
    const fallback = page.getByRole("dialog", {
      name: "Fallback model of the medium tier",
    });
    await fallback.getByRole("combobox", { name: "Provider" }).click();
    await page.getByRole("option", { name: "Cerebras", exact: true }).click();
    await fallback.getByRole("button", { name: "Show models" }).click();
    await page.getByRole("option", { name: /Qwen3.8 27B/ }).click();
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

    await page.goto("/settings/general");
    await waitForHydration(page);
    await page.getByRole("button", { name: "Edit Groq" }).click();
    const dialog = page.getByRole("dialog", { name: "Groq" });
    await dialog.getByRole("button", { name: "Delete provider" }).click();
    await page
      .getByRole("alertdialog", { name: "Delete Groq?" })
      .getByRole("button", { name: "Delete" })
      .click();
    await expect(page.getByRole("button", { name: "Edit Groq" })).toHaveCount(
      0,
    );
    await expect(
      page.getByText(
        "The provider of the medium primary model is not set up. Add it under Model providers.",
      ),
    ).toBeVisible();
  });
});
