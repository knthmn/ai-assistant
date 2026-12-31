import type { Page } from "@playwright/test";

const MD_BREAKPOINT_PX = 768;

export function isPhone(page: Page) {
  return (page.viewportSize()?.width ?? MD_BREAKPOINT_PX) < MD_BREAKPOINT_PX;
}

export async function openThreadSearch(page: Page) {
  if (isPhone(page)) {
    await page.getByRole("button", { name: "Thread actions" }).click();
    await page.getByRole("menuitem", { name: "Search in this thread" }).click();
    return;
  }
  await page.getByRole("button", { name: "Search in this thread" }).click();
}

export async function openNavigation(page: Page) {
  if (isPhone(page)) {
    await page.getByRole("button", { name: "Open menu" }).click();
  }
}

export async function returnToMainChat(page: Page) {
  if (isPhone(page)) {
    await page
      .getByRole("link", { name: /^(Close thread|Back to chat)/ })
      .click();
    return;
  }
  await page
    .getByRole("navigation", { name: "Main" })
    .getByRole("link", { name: /^Main chat/ })
    .click();
}
