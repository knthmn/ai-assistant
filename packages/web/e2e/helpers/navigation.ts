import type { Page } from "@playwright/test";

const MD_BREAKPOINT_PX = 768;

export async function openNavigation(page: Page) {
  const width = page.viewportSize()?.width ?? MD_BREAKPOINT_PX;
  if (width < MD_BREAKPOINT_PX) {
    await page.getByRole("button", { name: "Open menu" }).click();
  }
}
