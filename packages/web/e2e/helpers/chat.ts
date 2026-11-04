import { randomUUID } from "node:crypto";

import { expect, type Page } from "@playwright/test";

export async function postChatMessage(page: Page, text: string) {
  const response = await page.request.post("/api/rpc/chat/send", {
    headers: { "x-csrf-token": "orpc" },
    data: { json: { text, clientKey: randomUUID() }, meta: [] },
  });
  expect(response.status()).toBe(200);
}

export async function postChatMessages(page: Page, tag: string, count: number) {
  for (let index = 0; index < count; index += 1) {
    await postChatMessage(page, `${tag} ${String(index)}`);
  }
}

export function chatFileInput(page: Page) {
  return page.locator("input[type=file]:not([capture])");
}
