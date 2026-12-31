import { randomUUID } from "node:crypto";

import test from "@playwright/test";

import { postChatMessage, postChatMessages } from "./helpers/chat";
import { openNavigation } from "./helpers/navigation";
import { waitForHydration } from "./helpers/waitForHydration";

const expect = test.expect;

test.describe("App frame", () => {
  test("moves between chat and settings", async ({ page }) => {
    await page.goto("/");
    await waitForHydration(page);

    await openNavigation(page);
    await expect(
      page.getByRole("link", { name: /^Main chat/ }),
    ).toHaveAttribute("aria-current", "page");
    await expect(
      page.getByRole("link", { name: "Settings", exact: true }),
    ).not.toHaveAttribute("aria-current");
    await page.getByRole("link", { name: "Settings", exact: true }).click();

    await expect(page).toHaveURL("/settings/general");
    await expect(page).toHaveTitle("General · Settings · AI Assistant");
    await expect(
      page.getByRole("heading", { name: "Settings", level: 1 }),
    ).toBeFocused();
    await expect(page.getByRole("textbox", { name: "Message" })).toBeHidden();

    await openNavigation(page);
    await expect(
      page.getByRole("link", { name: "Settings", exact: true }),
    ).toHaveAttribute("aria-current", "page");
    await expect(
      page.getByRole("link", { name: /^Main chat/ }),
    ).not.toHaveAttribute("aria-current");
    await page.getByRole("link", { name: /^Main chat/ }).click();

    await expect(page).toHaveURL("/");
    await expect(page).toHaveTitle("Chat · AI Assistant");
    await expect(
      page.getByRole("heading", { name: "Main chat", level: 1 }),
    ).toBeFocused();
    await expect(page.getByRole("textbox", { name: "Message" })).toBeVisible();
  });

  test("keeps the draft when the user leaves the chat", async ({ page }) => {
    await page.goto("/");
    await waitForHydration(page);
    const composer = page.getByRole("textbox", { name: "Message" });
    await composer.fill("A draft");

    await openNavigation(page);
    await page.getByRole("link", { name: "Settings", exact: true }).click();
    await expect(page).toHaveURL("/settings/general");
    await page.goBack();

    await expect(page).toHaveURL("/");
    await expect(composer).toHaveValue("A draft");

    await page.goForward();
    await expect(page).toHaveURL("/settings/general");
    await openNavigation(page);
    await page.getByRole("link", { name: /^Main chat/ }).click();

    await expect(composer).toHaveValue("A draft");
  });

  test("loads the chat after the settings page opened first", async ({
    page,
  }) => {
    await page.goto("/settings/general");
    await waitForHydration(page);
    await expect(
      page.getByRole("heading", { name: "Settings", level: 1 }),
    ).toBeVisible();

    await openNavigation(page);
    await page.getByRole("link", { name: /^Main chat/ }).click();

    await expect(page.getByRole("textbox", { name: "Message" })).toBeVisible();
    await expect(page.getByText("Loading messages…")).toBeHidden();
  });
});

test.describe("Page tabs", () => {
  test("opens Monitoring on the Activity tab", async ({ page }) => {
    await page.goto("/");
    await waitForHydration(page);

    await openNavigation(page);
    const navigation = page.getByRole("navigation", { name: "Main" });
    for (const name of ["Browser", "Behavior", "Monitoring", "Settings"]) {
      await expect(
        navigation.getByRole("link", { name, exact: true }),
      ).toBeVisible();
    }
    await navigation.getByRole("link", { name: "Monitoring" }).click();

    await expect(page).toHaveURL("/monitoring/activity");
    await expect(page).toHaveTitle("Activity · Monitoring · AI Assistant");
    await expect(
      page.getByRole("heading", { name: "Monitoring", level: 1 }),
    ).toBeFocused();
    await expect(
      page
        .getByRole("navigation", { name: "Monitoring sections" })
        .getByRole("link", { name: "Activity" }),
    ).toHaveAttribute("aria-current", "page");
  });

  test("switches settings tabs and keeps the focus on the tab", async ({
    page,
  }) => {
    await page.goto("/settings");
    await waitForHydration(page);
    await expect(page).toHaveURL("/settings/general");

    const tabs = page.getByRole("navigation", { name: "Settings sections" });
    await expect(tabs.getByRole("link", { name: "General" })).toHaveAttribute(
      "aria-current",
      "page",
    );
    await tabs.getByRole("link", { name: "Account and Secrets" }).click();

    await expect(page).toHaveURL("/settings/accounts");
    await expect(page).toHaveTitle(
      "Account and Secrets · Settings · AI Assistant",
    );
    await expect(
      tabs.getByRole("link", { name: "Account and Secrets" }),
    ).toBeFocused();
    await expect(
      page.getByRole("heading", { name: "OAuth services", level: 2 }),
    ).toBeVisible();

    await tabs.getByRole("link", { name: "Triggers" }).click();
    await expect(page).toHaveURL("/settings/triggers");
    await expect(
      page.getByRole("heading", { name: "Timers", level: 2 }),
    ).toBeVisible();
  });

  test("opens behavior with instructions, notes and skills tabs", async ({
    page,
  }) => {
    await page.goto("/");
    await waitForHydration(page);

    await openNavigation(page);
    await page.getByRole("link", { name: "Behavior" }).click();

    await expect(page).toHaveURL("/behavior/instructions");
    await expect(page).toHaveTitle("Instructions · Behavior · AI Assistant");
    await expect(
      page.getByRole("heading", { name: "Behavior", level: 1 }),
    ).toBeFocused();
    const tabs = page.getByRole("navigation", { name: "Behavior sections" });
    await expect(tabs.getByRole("link")).toHaveText([
      "Instructions",
      "Notes",
      "Skills",
    ]);
    await tabs.getByRole("link", { name: "Skills" }).click();

    await expect(page).toHaveURL("/behavior/skills");
    await expect(tabs.getByRole("link", { name: "Skills" })).toHaveAttribute(
      "aria-current",
      "page",
    );
  });
});

test.describe("App frame on a narrow screen", () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test("Back dismisses the menu before leaving the current page", async ({
    page,
  }) => {
    await page.goto("/");
    await waitForHydration(page);
    await openNavigation(page);
    await page.getByRole("link", { name: "Settings", exact: true }).click();
    await expect(page).toHaveURL("/settings/general");
    const menu = page.getByRole("dialog", { name: "AI Assistant" });
    await expect(menu).toBeHidden();

    await openNavigation(page);
    await expect(menu).toBeVisible();
    await page.goBack();
    await expect(menu).toBeHidden();
    await expect(page).toHaveURL("/settings/general");
    await expect(page.getByRole("button", { name: "Open menu" })).toBeFocused();

    await page.goBack();
    await expect(page).toHaveURL("/");
    await expect(menu).toBeHidden();
  });

  test("a section link opens its default tab from another tab", async ({
    page,
  }) => {
    await page.goto("/settings/triggers");
    await waitForHydration(page);
    await openNavigation(page);
    await page.getByRole("link", { name: "Settings", exact: true }).click();
    await expect(page).toHaveURL("/settings/general");
    await page.goBack();
    await expect(page).toHaveURL("/settings/triggers");
    await expect(page.getByRole("dialog")).toBeHidden();
  });

  test("cancelling a menu navigation returns to unsaved instructions", async ({
    page,
  }) => {
    await page.goto("/behavior/instructions");
    await waitForHydration(page);
    const field = page.getByLabel("Instructions for the assistant");
    await field.fill("Write briefly.");
    await openNavigation(page);
    await page.getByRole("link", { name: "New thread", exact: true }).click();
    await expect(page.getByRole("alertdialog")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog")).toBeHidden();
    await expect(page).toHaveURL("/behavior/instructions");
    await expect(field).toBeFocused();
    await expect(field).toHaveValue("Write briefly.");
    const warned = await page.evaluate(() => {
      const event = new Event("beforeunload", { cancelable: true });
      window.dispatchEvent(event);
      return event.defaultPrevented;
    });
    expect(warned).toBe(true);

    await openNavigation(page);
    await page.getByRole("link", { name: /^Main chat/ }).click();
    await page.getByRole("button", { name: "Leave without saving" }).click();
    await expect(
      page.getByRole("heading", { name: "Main chat" }),
    ).toBeVisible();
    await expect(page).toHaveURL("/");
  });

  test("closes the menu with Escape", async ({ page }) => {
    await page.goto("/");
    await waitForHydration(page);

    await page.getByRole("button", { name: "Open menu" }).click();
    await expect(
      page.getByRole("dialog", { name: "AI Assistant" }),
    ).toBeVisible();
    await page.keyboard.press("Escape");

    await expect(page.getByRole("dialog")).toBeHidden();
    await expect(page.getByRole("button", { name: "Open menu" })).toBeFocused();
  });

  test("closes the menu after the user picks a page", async ({ page }) => {
    await page.goto("/");
    await waitForHydration(page);

    await page.getByRole("button", { name: "Open menu" }).click();
    await page.getByRole("link", { name: "Settings", exact: true }).click();

    await expect(page).toHaveURL("/settings/general");
    await expect(page.getByRole("dialog")).toBeHidden();
    await expect(
      page.getByRole("heading", { name: "Settings", level: 1 }),
    ).toBeFocused();
  });

  test("closes the menu when the user picks the current page", async ({
    page,
  }) => {
    await page.goto("/");
    await waitForHydration(page);

    await page.getByRole("button", { name: "Open menu" }).click();
    await page.getByRole("link", { name: /^Main chat/ }).click();

    await expect(page.getByRole("dialog")).toBeHidden();
    await expect(page.getByRole("button", { name: "Open menu" })).toBeFocused();
  });

  test("keeps the menu open after a modified click", async ({
    page,
    context,
  }) => {
    await page.goto("/");
    await waitForHydration(page);

    await page.getByRole("button", { name: "Open menu" }).click();
    const newPage = context.waitForEvent("page");
    await page
      .getByRole("link", { name: "Settings", exact: true })
      .click({ modifiers: ["ControlOrMeta"] });
    await (await newPage).close();

    await expect(page.getByRole("dialog")).toBeVisible();
    await expect(page).toHaveURL("/");
  });

  test("closes the menu when the screen gets wide", async ({ page }) => {
    await page.goto("/settings/general");
    await waitForHydration(page);

    await page.getByRole("button", { name: "Open menu" }).click();
    await expect(page.getByRole("dialog")).toBeVisible();
    await page.setViewportSize({ width: 1280, height: 800 });

    await expect(page.getByRole("dialog")).toBeHidden();
    await expect(
      page.getByRole("heading", { name: "Settings", level: 1 }),
    ).toBeFocused();
    await page.getByRole("link", { name: /^Main chat/ }).click();
    await expect(page).toHaveURL("/");
  });
});

test.describe("App frame keeps the chat state", () => {
  test("keeps the scroll position when the user leaves the chat", async ({
    page,
  }) => {
    const tag = randomUUID();
    await postChatMessages(page, tag, 30);
    await page.clock.install();
    await page.goto("/");
    await waitForHydration(page);
    const thread = page.getByRole("region", { name: "Messages" });
    await expect(page.getByText(`${tag} 29`, { exact: true })).toBeVisible();
    await thread.evaluate((element) => {
      element.scrollTop = 200;
    });
    const anchor = thread.getByText(`${tag} 10`, { exact: true });
    const anchorTop = async () =>
      anchor.evaluate((element) => element.getBoundingClientRect().top);
    const before = await anchorTop();

    await openNavigation(page);
    await page.getByRole("link", { name: "Settings", exact: true }).click();
    await expect(page).toHaveURL("/settings/general");
    await expect(
      page.getByRole("heading", { name: "Settings", level: 1 }),
    ).toBeVisible();
    await postChatMessage(page, `${tag} while away`);
    await page.clock.fastForward("10:00");
    await page.goBack();

    await expect(thread).toBeVisible();
    await expect
      .poll(async () => Math.abs((await anchorTop()) - before))
      .toBeLessThanOrEqual(2);
  });

  test("keeps a position just above the bottom", async ({ page }) => {
    const tag = randomUUID();
    await postChatMessages(page, tag, 12);
    await page.goto("/");
    await waitForHydration(page);
    const thread = page.getByRole("region", { name: "Messages" });
    await expect(page.getByText(`${tag} 11`, { exact: true })).toBeVisible();
    await thread.evaluate((element) => {
      element.scrollTop = element.scrollHeight - element.clientHeight - 150;
    });
    const anchor = thread.getByText(`${tag} 11`, { exact: true });
    const anchorTop = async () =>
      anchor.evaluate((element) => element.getBoundingClientRect().top);
    const before = await anchorTop();

    await openNavigation(page);
    await page.getByRole("link", { name: "Settings", exact: true }).click();
    await expect(page).toHaveURL("/settings/general");
    await expect(
      page.getByRole("heading", { name: "Settings", level: 1 }),
    ).toBeVisible();
    await page.goBack();

    await expect(thread).toBeVisible();
    await expect
      .poll(async () => Math.abs((await anchorTop()) - before))
      .toBeLessThanOrEqual(2);
    await expect(
      page.getByRole("button", { name: "Jump to latest" }),
    ).toBeHidden();
  });

  test("keeps the draft after a reload", async ({ page }) => {
    await page.goto("/");
    await waitForHydration(page);
    const draft = `Draft ${randomUUID()}`;
    await page.getByRole("textbox", { name: "Message" }).fill(draft);

    await page.reload();
    await waitForHydration(page);

    await expect(page.getByRole("textbox", { name: "Message" })).toHaveValue(
      draft,
    );
  });

  test("keeps a failed message after the user leaves the chat", async ({
    page,
  }) => {
    await page.route("**/api/rpc/chat/send", (route) => route.abort());
    await page.goto("/");
    await waitForHydration(page);
    const text = `Offline ${randomUUID()}`;
    await page.getByRole("textbox", { name: "Message" }).fill(text);
    await page.getByRole("button", { name: "Send" }).click();
    await expect(
      page.getByText(
        "Could not confirm that this was sent. Retry never sends it twice.",
      ),
    ).toBeVisible();

    await openNavigation(page);
    await page.getByRole("link", { name: "Settings", exact: true }).click();
    await expect(page).toHaveURL("/settings/general");
    await page.unroute("**/api/rpc/chat/send");
    await page.goBack();

    await expect(page.getByText(text, { exact: true })).toBeVisible();
    await page.getByRole("button", { name: "Retry" }).click();
    await expect(
      page.getByText(
        "Could not confirm that this was sent. Retry never sends it twice.",
      ),
    ).toBeHidden();
    await expect(page.getByText(text, { exact: true })).toBeVisible();
  });

  test("shows messages that arrived while the user was away", async ({
    page,
  }) => {
    await page.goto("/");
    await waitForHydration(page);
    await expect(page.getByRole("textbox", { name: "Message" })).toBeVisible();
    await openNavigation(page);
    await page.getByRole("link", { name: "Settings", exact: true }).click();
    await expect(page).toHaveURL("/settings/general");

    const text = `Sent while away ${randomUUID()}`;
    await postChatMessage(page, text);
    await page.goBack();

    await expect(page.getByText(text, { exact: true })).toBeInViewport();
  });
});
