import test from "@playwright/test";

import { chooseOption } from "./helpers/select";
import { waitForHydration } from "./helpers/waitForHydration";

const expect = test.expect;

async function save(page: Parameters<typeof waitForHydration>[0]) {
  await page.getByRole("button", { name: "Save web search settings" }).click();
  await expect(page.getByText("Web search settings saved.")).toBeVisible();
}

test.describe("Web search settings", () => {
  test("saves, reloads, replaces, and removes provider keys", async ({
    page,
  }) => {
    const exaKey = "e2e-exa-secret";
    const braveKey = "e2e-brave-secret";
    const replacement = "e2e-brave-replacement";

    await page.goto("/settings/general");
    await waitForHydration(page);
    const provider = page.getByRole("combobox", {
      name: "Default search provider",
    });
    await expect(provider).toHaveText("Exa");
    await expect(
      page.getByRole("button", { name: "Remove saved key" }),
    ).toHaveCount(0);

    await page.getByLabel("Exa API key (optional)").fill(exaKey);
    await save(page);
    await page.reload();
    await waitForHydration(page);
    await expect(page.getByLabel("Exa API key (optional)")).toHaveValue("");
    await expect(page.getByLabel("Exa API key (optional)")).toHaveAttribute(
      "placeholder",
      "••••••••",
    );

    await chooseOption(page, "Default search provider", "Brave");
    await expect(
      page.getByText("Brave search needs an API key."),
    ).toBeVisible();
    await page.getByLabel("Brave API key").fill(braveKey);
    await save(page);
    await page.reload();
    await waitForHydration(page);
    await expect(provider).toHaveText("Brave");
    await expect(
      page.getByText("A key is saved. Leave this blank to keep it."),
    ).toBeVisible();

    await page.getByLabel("Brave API key").fill(replacement);
    await save(page);
    const response = await page.request.post("/api/rpc/webSettings/get", {
      headers: { "x-csrf-token": "orpc" },
      data: { json: null, meta: [] },
    });
    expect(response.status()).toBe(200);
    const responseText = await response.text();
    expect(responseText).not.toContain(exaKey);
    expect(responseText).not.toContain(braveKey);
    expect(responseText).not.toContain(replacement);

    await page.getByRole("button", { name: "Remove saved key" }).click();
    await save(page);
    await expect(
      page.getByText("Brave search needs an API key."),
    ).toBeVisible();

    await chooseOption(page, "Default search provider", "Exa");
    await expect(
      page.getByText("A key is saved. Leave this blank to keep it."),
    ).toBeVisible();
    await page.getByRole("button", { name: "Remove saved key" }).click();
    await save(page);
    await expect(
      page.getByRole("button", { name: "Remove saved key" }),
    ).toHaveCount(0);
  });

  test("rejects an update without the CSRF header", async ({ request }) => {
    const response = await request.post("/api/rpc/webSettings/update", {
      data: {
        json: { provider: "exa", apiKey: "must-not-be-saved" },
        meta: [],
      },
    });

    expect(response.status()).toBe(403);
  });
});
