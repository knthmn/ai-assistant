import test, { type Locator, type Page } from "@playwright/test";

export async function longPress(page: Page, target: Locator) {
  const box = await target.boundingBox();
  if (box === null) throw new Error("The message has no box");
  const point = [{ x: box.x + box.width / 2, y: box.y + box.height / 2 }];
  const session = await page.context().newCDPSession(page);
  await session.send("Input.dispatchTouchEvent", {
    type: "touchStart",
    touchPoints: point,
  });
  await test
    .expect(page.getByRole("menu", { name: "Message actions" }))
    .toBeVisible();
  await session.send("Input.dispatchTouchEvent", {
    type: "touchEnd",
    touchPoints: [],
  });
  await session.detach();
}
