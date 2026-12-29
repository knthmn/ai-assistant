import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";

import test from "@playwright/test";

import { getPaths } from "../src/server/paths.ts";
import { scanForA11yViolations, summarizeViolations } from "./helpers/a11y";
import { waitForHydration } from "./helpers/waitForHydration";
import { DATA_DIR_FILE, SERVER_URL } from "./serverEnv.ts";

const expect = test.expect;

function openDatabase() {
  const dataDir = readFileSync(DATA_DIR_FILE, "utf8");
  return new DatabaseSync(getPaths(dataDir).appDatabaseFile);
}

function seedWebhook(
  name: string,
  secretSource: "none" | "user" = "none",
  handler = "",
) {
  const token = randomBytes(32).toString("base64url");
  const database = openDatabase();
  try {
    const now = Date.now();
    database
      .prepare(
        `insert into webhook (id, name, purpose, token, handler, secret_source, max_body_bytes, max_requests_per_hour, request_count, created_at, updated_at)
         values (?, ?, ?, ?, ?, ?, 1048576, 60, 0, ?, ?)`,
      )
      .run(
        crypto.randomUUID(),
        name,
        "Tell the user about pushes",
        token,
        handler,
        secretSource,
        now,
        now,
      );
  } finally {
    database.close();
  }
  return token;
}

test.describe("Webhooks", () => {
  test("accepts requests without a session and stops after deletion", async ({
    page,
    playwright,
  }) => {
    const name = `e2e-${randomBytes(4).toString("hex")}`;
    const token = seedWebhook(name);
    const outside = await playwright.request.newContext({
      baseURL: SERVER_URL,
      storageState: { cookies: [], origins: [] },
    });

    try {
      const accepted = await outside.post(`/api/webhooks/${token}`, {
        data: { ref: "refs/heads/main" },
      });
      expect(accepted.status()).toBe(200);
      for (const method of ["GET", "PUT", "PATCH", "DELETE"]) {
        const response = await outside.fetch(`/api/webhooks/${token}`, {
          method,
        });
        expect(response.status()).toBe(200);
      }
      expect((await outside.post("/api/webhooks/unknown")).status()).toBe(404);

      await page.goto("/settings/triggers");
      await waitForHydration(page);
      const row = page
        .getByRole("listitem")
        .filter({ has: page.getByRole("button", { name, exact: true }) });
      const item = page.getByRole("dialog", { name });
      await expect(row.getByText(/^Last request /)).toBeVisible();
      await row.getByRole("button", { name, exact: true }).click();
      await expect(item.getByText("Tell the user about pushes")).toBeVisible();
      await expect(item.getByText(`/api/webhooks/${token}`)).toBeVisible();
      await expect(item.getByText(/^5 requests$/)).toBeVisible();
      expect(summarizeViolations(await scanForA11yViolations(page))).toEqual(
        [],
      );

      await item.getByRole("button", { name: "Delete webhook" }).click();

      const dialog = page.getByRole("alertdialog");
      await dialog.getByRole("button", { name: "Delete webhook" }).click();
      await expect(page.getByText("Webhook deleted.")).toBeVisible();
      await expect(item).toBeHidden();

      expect(
        (await outside.post(`/api/webhooks/${token}`, { data: {} })).status(),
      ).toBe(404);
    } finally {
      await outside.dispose();
    }
  });

  test("asks for a user signing secret without WCAG AA violations", async ({
    page,
  }) => {
    const name = `e2e-${randomBytes(4).toString("hex")}`;
    seedWebhook(name, "user");

    await page.goto("/settings/triggers");
    await waitForHydration(page);
    const row = page
      .getByRole("listitem")
      .filter({ has: page.getByRole("button", { name, exact: true }) });
    const item = page.getByRole("dialog", { name });
    await expect(row.getByText("Needs a signing secret")).toBeVisible();
    await row.getByRole("button", { name: `Enter secret for ${name}` }).click();
    await item.getByRole("button", { name: "Save secret" }).click();
    await expect(item.getByText("Enter the signing secret.")).toBeVisible();
    expect(summarizeViolations(await scanForA11yViolations(page))).toEqual([]);

    await item.getByLabel("Signing secret").fill("whsec_e2e_secret");
    await item.getByRole("button", { name: "Save secret" }).click();
    await expect(item.getByText("Secret saved.")).toBeVisible();
    expect(await page.content()).not.toContain("whsec_e2e_secret");

    await item.getByRole("button", { name: "Delete webhook" }).click();

    await page
      .getByRole("alertdialog")
      .getByRole("button", { name: "Delete webhook" })
      .click();
    await expect(item).toBeHidden();
  });

  test("runs a handler in the production build", async ({ playwright }) => {
    const name = `e2e-${randomBytes(4).toString("hex")}`;
    const token = seedWebhook(
      name,
      "none",
      "async function handle(request) { const digest = await crypto.subtle.digest('SHA-256', request.body); return { wake: false, note: new URL('https://x.test/' + new Uint8Array(digest).length).pathname }; }",
    );
    const outside = await playwright.request.newContext({
      baseURL: SERVER_URL,
      storageState: { cookies: [], origins: [] },
    });
    try {
      const response = await outside.post(`/api/webhooks/${token}`, {
        data: { ref: "refs/heads/main" },
      });
      expect(response.status()).toBe(200);
    } finally {
      await outside.dispose();
    }

    await expect
      .poll(() => {
        const database = openDatabase();
        try {
          return database
            .prepare(
              "select r.state, r.note from webhook_request r join webhook w on w.id = r.webhook_id where w.name = ?",
            )
            .all(name);
        } finally {
          database.close();
        }
      })
      .toEqual([{ state: "dropped", note: "/32" }]);
  });
});
