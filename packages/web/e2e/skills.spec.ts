import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import test from "@playwright/test";

import { getPaths } from "../src/server/paths.ts";
import { scanForA11yViolations, summarizeViolations } from "./helpers/a11y";
import { waitForHydration } from "./helpers/waitForHydration";
import { DATA_DIR_FILE } from "./serverEnv.ts";

const expect = test.expect;

function skillDirectory(name: string) {
  const dataDir = readFileSync(DATA_DIR_FILE, "utf8");
  return join(getPaths(dataDir).sandboxSkills, name);
}

function seedSkill(name: string) {
  const directory = skillDirectory(name);
  mkdirSync(join(directory, "scripts"), { recursive: true });
  writeFileSync(
    join(directory, "SKILL.md"),
    `---\nname: ${name}\ndescription: Add a task to Notion\n---\n# Steps\n\nRun \`scripts/add.sh\`.\n`,
  );
  writeFileSync(join(directory, "scripts", "add.sh"), "echo add");
}

test.describe("Agent skills", () => {
  test("shows and deletes a skill without WCAG AA violations", async ({
    page,
  }) => {
    const name = `e2e-${randomBytes(4).toString("hex")}`;
    seedSkill(name);

    await page.goto("/behavior/skills");
    await waitForHydration(page);
    const item = page.getByRole("article", { name });
    await expect(item.getByText("Add a task to Notion")).toBeVisible();

    await item.getByRole("button", { name: "Instructions" }).click();
    await expect(
      item.getByRole("heading", { name: "Steps", level: 4 }),
    ).toBeVisible();
    await expect(
      item.getByRole("listitem").filter({ hasText: "scripts/add.sh" }),
    ).toBeVisible();
    expect(summarizeViolations(await scanForA11yViolations(page))).toEqual([]);

    await item.getByRole("button", { name: `Actions for ${name}` }).click();
    await page.getByRole("menuitem", { name: "Delete skill" }).click();
    await page
      .getByRole("alertdialog")
      .getByRole("button", { name: "Delete skill" })
      .click();
    await expect(item).toHaveCount(0);
    await expect(
      page.getByRole("status").filter({ hasText: "Skill deleted." }),
    ).toBeFocused();
    expect(existsSync(skillDirectory(name))).toBe(false);
  });
});
