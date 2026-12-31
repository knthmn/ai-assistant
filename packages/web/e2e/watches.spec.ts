import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";

import test from "@playwright/test";

import { defaultAccess } from "../src/definitions/connection.defn.ts";
import { getPaths } from "../src/server/paths.ts";
import { scanForA11yViolations, summarizeViolations } from "./helpers/a11y";
import { seedOAuth } from "./helpers/oauthSeed";
import { waitForHydration } from "./helpers/waitForHydration";
import { DATA_DIR_FILE, SERVER_URL } from "./serverEnv.ts";

const expect = test.expect;

function seedWatch(database: DatabaseSync, id: string, name: string) {
  const now = Date.now();
  const connection = {
    provider: "google",
    access: defaultAccess,
    requested: defaultAccess,
  };
  const filters = {
    folders: [
      { id: "INBOX", name: "Inbox" },
      { id: "SPAM", name: "Spam", kind: "spam" },
      { id: "TRASH", name: "Trash", kind: "trash" },
    ],
    from: ["shop.example"],
    to: [],
    subject: [],
  };
  database
    .prepare("update oauth_integration set key=?, connection=? where id=?")
    .run(`connection:google/${id}`, JSON.stringify(connection), id);
  database
    .prepare(
      `insert into watch_source (integration_id, revision, topic, service_account)
       values (?, 1, 'projects/example-project/topics/gmail', 'push@example-project.iam.gserviceaccount.com')`,
    )
    .run(id);
  database
    .prepare(
      `insert into watch (id, integration_id, start_position, event, name, filters, instruction, folder_missing, created_at, updated_at)
       values (?, ?, '1', 'mail.new', ?, ?, 'Note the amount.', 0, ?, ?)`,
    )
    .run(randomUUID(), id, name, JSON.stringify(filters), now, now);
}

test("rejects unsigned Gmail pushes and lets the user delete a paused watch", async ({
  page,
  playwright,
}) => {
  const outside = await playwright.request.newContext({
    baseURL: SERVER_URL,
    storageState: { cookies: [], origins: [] },
  });
  const database = new DatabaseSync(
    getPaths(readFileSync(DATA_DIR_FILE, "utf8")).appDatabaseFile,
  );
  const { id } = seedOAuth({
    accounts: [{ name: "sam@example.com", granted: [] }],
  });
  const name = `Invoices ${id}`;
  try {
    seedWatch(database, id, name);
    const url = `/api/webhooks/outlook/${id}`;
    const challenge = await outside.post(
      `${url}?validationToken=example%2Bvalue`,
    );
    expect(challenge.status()).toBe(200);
    expect(await challenge.text()).toBe("example+value");
    const forged = await outside.post(url, {
      data: { value: [{ subscriptionId: id, clientState: randomUUID() }] },
    });
    expect(forged.status()).toBe(401);
    const response = await outside.post(`/api/webhooks/gmail/${id}`, {
      data: {},
    });
    expect(response.status()).toBe(401);
    await page.goto("/settings/triggers");
    await waitForHydration(page);
    const watch = page.getByRole("button", { name, exact: true });
    await watch.click();
    const dialog = page.getByRole("dialog", { name });
    await expect(dialog.getByText("Inbox, Spam, or Trash")).toBeVisible();
    await expect(
      dialog.getByText("Includes mail deleted after delivery."),
    ).toBeVisible();
    await expect(dialog.getByText("Note the amount.")).toBeVisible();
    await expect(
      dialog.getByText("Paused. Sign in to the account again."),
    ).toBeVisible();
    expect(summarizeViolations(await scanForA11yViolations(page))).toEqual([]);
    await dialog.getByRole("button", { name: "Delete watch" }).click();
    await page
      .getByRole("alertdialog")
      .getByRole("button", { name: "Delete watch" })
      .click();
    await expect(
      page.getByRole("status").filter({ hasText: "Watch deleted." }),
    ).toBeFocused();
    await expect(watch).toHaveCount(0);
    expect(
      database.prepare("select id from watch where integration_id=?").get(id),
    ).toBeUndefined();
  } finally {
    await outside.dispose();
    database.prepare("delete from watch where integration_id=?").run(id);
    database.prepare("delete from watch_source where integration_id=?").run(id);
    database
      .prepare("delete from oauth_account where integration_id=?")
      .run(id);
    database.prepare("delete from oauth_integration where id=?").run(id);
    database.close();
  }
});
