import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";

import test from "@playwright/test";

import { getPaths } from "../src/server/paths.ts";
import { scanForA11yViolations, summarizeViolations } from "./helpers/a11y";
import { waitForHydration } from "./helpers/waitForHydration";
import { DATA_DIR_FILE } from "./serverEnv.ts";

const expect = test.expect;

function seedSecret(
  name: string,
  policy: {
    mode: "inject" | "reveal";
    hosts: string[];
    pending?: { mode: "inject" | "reveal"; hosts: string[] };
  },
) {
  const dataDir = readFileSync(DATA_DIR_FILE, "utf8");
  const database = new DatabaseSync(getPaths(dataDir).appDatabaseFile);
  try {
    const now = Date.now();
    database
      .prepare(
        `insert into secret (id, key, mode, hosts, placeholder, pending_mode, pending_hosts, revision, created_at, updated_at)
         values (?, ?, ?, ?, ?, ?, ?, 1, ?, ?)`,
      )
      .run(
        crypto.randomUUID(),
        name,
        policy.mode,
        JSON.stringify(policy.hosts),
        `AIA_SECRET_${randomBytes(16).toString("hex")}`,
        policy.pending?.mode ?? null,
        policy.pending === undefined
          ? null
          : JSON.stringify(policy.pending.hosts),
        now,
        now,
      );
  } finally {
    database.close();
  }
}

test.describe("Agent secrets", () => {
  test("sets, hides and deletes a value", async ({ page }, testInfo) => {
    const name = `e2e-${randomBytes(4).toString("hex")}`;
    const value = `e2e-value-${testInfo.project.name}`;
    seedSecret(name, { mode: "reveal", hosts: [] });

    await page.goto("/settings/accounts");
    await waitForHydration(page);
    const item = page.getByRole("article", { name });
    await expect(item.getByText("Reveal to the machine")).toBeVisible();
    const note = item.getByRole("note");
    await expect(note).toContainText("can read this value.");
    await note.getByRole("button", { name: "Details" }).click();
    await expect(note).toContainText(
      "can read this value and send it anywhere",
    );

    await item.getByLabel("Value").fill(value);
    await item.getByRole("button", { name: "Save value" }).click();
    await expect(item.getByText("Value saved.")).toBeVisible();

    await page.reload();
    await waitForHydration(page);
    await expect(item.getByText("Reveal to the machine")).toBeHidden();
    await item.getByRole("button", { name, exact: true }).click();
    await expect(item.getByText(/^Set on /)).toBeVisible();
    expect(await page.content()).not.toContain(value);
    const response = await page.request.post("/api/rpc/secret/list", {
      headers: { "x-csrf-token": "orpc" },
      data: { json: null, meta: [] },
    });
    expect(response.status()).toBe(200);
    const listed = await response.text();
    expect(listed).toContain(name);
    expect(listed).not.toContain(value);
    expect(listed).not.toContain("AIA_SECRET_");

    await item.getByRole("button", { name: `Actions for ${name}` }).click();
    await page.getByRole("menuitem", { name: "Delete value" }).click();
    const dialog = page.getByRole("alertdialog", {
      name: `Delete the value of ${name}?`,
    });
    await dialog.getByRole("button", { name: "Delete value" }).click();
    await expect(item.getByText("Value deleted.")).toBeVisible();
    await expect(item.getByText("Not set")).toBeVisible();
  });

  test("reviews a proposed change without WCAG AA violations", async ({
    page,
  }) => {
    const name = `e2e-${randomBytes(4).toString("hex")}`;
    seedSecret(name, {
      mode: "inject",
      hosts: ["api.example.com"],
      pending: { mode: "inject", hosts: ["other.example.com"] },
    });

    await page.goto("/settings/accounts");
    await waitForHydration(page);
    const item = page.getByRole("article", { name });
    const proposal = item.getByRole("region", {
      name: "The assistant asks to change how this secret is used",
    });
    await expect(proposal.getByText("other.example.com")).toBeVisible();
    expect(summarizeViolations(await scanForA11yViolations(page))).toEqual([]);

    await proposal.getByRole("button", { name: "Reject change" }).click();
    await expect(item.getByText("Change rejected.")).toBeVisible();
    await expect(proposal).toBeHidden();
    await expect(item.getByText("api.example.com")).toBeVisible();
  });

  test("rejects a value update without the CSRF header", async ({
    request,
  }) => {
    const response = await request.post("/api/rpc/secret/setValue", {
      data: {
        json: { id: "x", revision: 1, value: "must-not-be-saved" },
        meta: [],
      },
    });

    expect(response.status()).toBe(403);
  });
});
