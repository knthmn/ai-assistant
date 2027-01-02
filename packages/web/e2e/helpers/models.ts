import test, { type Page } from "@playwright/test";

async function setTierSlot(page: Page, json: object) {
  const response = await page.request.post("/api/rpc/models/setTierSlot", {
    headers: { "x-csrf-token": "orpc" },
    data: { json, meta: [] },
  });
  test.expect(response.status()).toBe(200);
}

export async function resetModels(page: Page) {
  await setTierSlot(page, {
    tier: "assistant",
    role: "primary",
    selection: null,
  });
  await setTierSlot(page, {
    tier: "medium",
    role: "primary",
    selection: { provider: "openai", modelId: "gpt-4.1", thinkingLevel: "off" },
  });
  await setTierSlot(page, {
    tier: "medium",
    role: "fallback",
    selection: null,
  });
}
