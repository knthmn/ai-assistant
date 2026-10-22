import {
  mkdtemp,
  readdir,
  readFile,
  rm,
  stat,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { describe, expect, it } from "vite-plus/test";

import { APP_SKILL_FILES, installAppSkills } from "@/server/skills/appSkills";

describe("installAppSkills", () => {
  it("replaces the folder content with the bundled files", async () => {
    const target = await mkdtemp(join(tmpdir(), "ai-assistant-app-skills-"));
    try {
      await writeFile(join(target, "old.txt"), "old");

      installAppSkills(target, {
        "secrets/SKILL.md": "skill",
        "secrets/scripts/run.sh": "script",
      });

      expect(await readdir(target)).toEqual(["secrets"]);
      expect(
        await readFile(join(target, "secrets", "scripts", "run.sh"), "utf8"),
      ).toBe("script");
      expect(
        (await stat(join(target, "secrets", "scripts", "run.sh"))).mode & 0o100,
      ).toBe(0o100);
      expect(
        (await stat(join(target, "secrets", "SKILL.md"))).mode & 0o100,
      ).toBe(0);
    } finally {
      await rm(target, { recursive: true, force: true });
    }
  });

  it("rejects a path outside the folder", async () => {
    const target = await mkdtemp(join(tmpdir(), "ai-assistant-app-skills-"));
    try {
      expect(() => {
        installAppSkills(target, { "../escape.txt": "x" });
      }).toThrow("outside the skills folder");
    } finally {
      await rm(target, { recursive: true, force: true });
    }
  });

  it("maps bundled files to paths inside the skills folder", () => {
    for (const path of Object.keys(APP_SKILL_FILES)) {
      expect(path).toMatch(/^[a-z0-9][a-z0-9-]*\/.+/);
    }
  });
});
