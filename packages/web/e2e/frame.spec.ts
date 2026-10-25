import { randomUUID } from "node:crypto";

import test from "@playwright/test";

import { openNavigation } from "./helpers/navigation";
import { waitForHydration } from "./helpers/waitForHydration";

const expect = test.expect;

test.describe("App frame", () => {
  test("moves between chat and settings", async ({ page }) => {
    await page.goto("/");
    await waitForHydration(page);

    await openNavigation(page);
    await expect(page.getByRole("link", { name: "Chat" })).toHaveAttribute(
      "aria-current",
      "page",
    );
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
    await expect(page.getByRole("link", { name: "Chat" })).not.toHaveAttribute(
      "aria-current",
    );
    await page.getByRole("link", { name: "Chat" }).click();

    await expect(page).toHaveURL("/");
    await expect(page).toHaveTitle("Chat · AI Assistant");
    await expect(
      page.getByRole("heading", { name: "Chat", level: 1 }),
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
    await page.getByRole("link", { name: "Chat" }).click();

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
    await page.getByRole("link", { name: "Chat" }).click();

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
    await expect(navigation.getByRole("link")).toHaveText([
      "Chat",
      "Behavior",
      "Browser",
      "Monitoring",
      "Settings",
    ]);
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
    await tabs.getByRole("link", { name: "Secrets & accounts" }).click();

    await expect(page).toHaveURL("/settings/accounts");
    await expect(page).toHaveTitle(
      "Secrets & accounts · Settings · AI Assistant",
    );
    await expect(
      tabs.getByRole("link", { name: "Secrets & accounts" }),
    ).toBeFocused();
    await expect(
      page.getByRole("heading", { name: "OAuth accounts", level: 2 }),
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
    await expect(
      page.getByRole("heading", { name: "Skills", level: 2 }),
    ).toBeVisible();
  });
});

test.describe("App frame on a narrow screen", () => {
  test.use({ viewport: { width: 390, height: 844 } });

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
    await page.getByRole("link", { name: "Chat" }).click();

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
    await page.getByRole("link", { name: "Chat" }).click();
    await expect(page).toHaveURL("/");
  });
});

test.describe("App frame keeps the chat state", () => {
  test("keeps the scroll position when the user leaves the chat", async ({
    page,
  }) => {
    const tag = randomUUID();
    for (let index = 0; index < 30; index += 1) {
      const response = await page.request.post("/api/rpc/chat/send", {
        headers: { "x-csrf-token": "orpc" },
        data: {
          json: { text: `${tag} ${String(index)}`, clientKey: randomUUID() },
          meta: [],
        },
      });
      expect(response.status()).toBe(200);
    }
    await page.clock.install();
    await page.goto("/");
    await waitForHydration(page);
    const thread = page.getByRole("region", { name: "Messages" });
    await expect(page.getByText(`${tag} 29`, { exact: true })).toBeVisible();
    await thread.evaluate((element) => {
      element.scrollTop = 200;
    });

    await openNavigation(page);
    await page.getByRole("link", { name: "Settings", exact: true }).click();
    await expect(page).toHaveURL("/settings/general");
    await page.clock.fastForward("10:00");
    await page.goBack();

    await expect(thread).toBeVisible();
    expect(await thread.evaluate((element) => element.scrollTop)).toBe(200);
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
    const response = await page.request.post("/api/rpc/chat/send", {
      headers: { "x-csrf-token": "orpc" },
      data: { json: { text, clientKey: randomUUID() }, meta: [] },
    });
    expect(response.status()).toBe(200);
    await page.goBack();

    await expect(page.getByText(text, { exact: true })).toBeVisible();
  });
});
