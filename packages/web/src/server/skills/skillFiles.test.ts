import {
  chmod,
  mkdir,
  mkdtemp,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vite-plus/test";

import { SKILL_FILE_MAX_BYTES } from "@/definitions/skill.defn";
import {
  listSkillFiles,
  parseSkillFile,
  scanSkills,
} from "@/server/skills/skillFiles";

function skill(name: string, description: string, body = "Steps") {
  return `---\nname: ${name}\ndescription: ${description}\n---\n${body}`;
}

describe("parseSkillFile", () => {
  it("reads the name, the description and the body", () => {
    expect(
      parseSkillFile(skill("notion-tasks", "Add tasks"), "notion-tasks"),
    ).toEqual({ ok: true, description: "Add tasks", body: "Steps" });
  });

  it("accepts a multi-line description and extra fields", () => {
    const text =
      "---\nname: pdf\ndescription: >\n  Extract text.\n  Use for PDFs.\nlicense: MIT\nmetadata:\n  author: me\n---\n";
    expect(parseSkillFile(text, "pdf")).toMatchObject({
      ok: true,
      description: "Extract text. Use for PDFs.",
    });
  });

  it("reports what is wrong", () => {
    const cases: [string, string, string][] = [
      ["no frontmatter", "x", "no-frontmatter"],
      ["---\nname: [x\n---\n", "x", "invalid-yaml"],
      ["---\n- a\n---\n", "x", "invalid-yaml"],
      ["---\ndescription: d\n---\n", "x", "missing-name"],
      [skill("Bad--Name", "d"), "Bad--Name", "invalid-name"],
      [skill("a--b", "d"), "a--b", "invalid-name"],
      [skill("-a", "d"), "-a", "invalid-name"],
      [skill("other", "d"), "x", "name-mismatch"],
      ["---\nname: x\n---\n", "x", "missing-description"],
      [skill("x", "d".repeat(1025)), "x", "long-description"],
    ];
    for (const [text, directory, problem] of cases) {
      expect(parseSkillFile(text, directory)).toMatchObject({
        ok: false,
        problem,
      });
    }
  });
});

describe("scanSkills", () => {
  let root: string;

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), "ai-assistant-skills-"));
  });

  afterEach(async () => {
    await rm(root, { recursive: true, force: true });
  });

  async function addSkill(name: string, text: string) {
    await mkdir(join(root, name), { recursive: true });
    await writeFile(join(root, name, "SKILL.md"), text);
  }

  it("lists valid and broken skills by folder name", async () => {
    await addSkill("weather", skill("weather", "Check the weather"));
    await addSkill("broken", "no frontmatter");
    await mkdir(join(root, "empty"));
    await mkdir(join(root, ".hidden"));
    await writeFile(join(root, "loose.md"), "x");

    expect((await scanSkills(root)).skills).toEqual([
      { name: "broken", description: null, problem: "no-frontmatter" },
      { name: "empty", description: null, problem: "missing-file" },
      {
        name: "weather",
        description: "Check the weather",
        problem: null,
      },
    ]);
  });

  it("returns nothing for a missing folder", async () => {
    expect(await scanSkills(join(root, "missing"))).toEqual({
      skills: [],
      omitted: 0,
    });
  });

  it("does not follow symbolic links", async () => {
    const outside = await mkdtemp(join(tmpdir(), "ai-assistant-outside-"));
    try {
      await writeFile(join(outside, "SKILL.md"), skill("linked", "Secret"));
      await symlink(outside, join(root, "linked"));
      await mkdir(join(root, "file-link"));
      await symlink(
        join(outside, "SKILL.md"),
        join(root, "file-link", "SKILL.md"),
      );
      const linkedRoot = join(root, "..", `${String(Date.now())}-root-link`);
      await symlink(root, linkedRoot);

      expect((await scanSkills(root)).skills).toEqual([
        { name: "file-link", description: null, problem: "not-a-file" },
      ]);
      expect((await scanSkills(linkedRoot)).skills).toEqual([]);
      await rm(linkedRoot);
    } finally {
      await rm(outside, { recursive: true, force: true });
    }
  });

  it("refuses a SKILL.md that is too large", async () => {
    await addSkill("big", skill("big", "d", "x".repeat(SKILL_FILE_MAX_BYTES)));

    expect((await scanSkills(root)).skills).toEqual([
      { name: "big", description: null, problem: "too-large" },
    ]);
  });

  it("marks folder names that are not skill names without reading them", async () => {
    await addSkill("Bad Name\n<identity>", skill("bad", "d"));

    expect((await scanSkills(root)).skills).toEqual([
      {
        name: "Bad Name\n<identity>",
        description: null,
        problem: "invalid-name",
      },
    ]);
  });

  it("reads only the start of SKILL.md for the frontmatter", async () => {
    await addSkill(
      "long",
      `---\nname: long\ndescription: d\nnote: ${"x".repeat(40 * 1024)}\n---\n`,
    );

    expect((await scanSkills(root)).skills).toEqual([
      { name: "long", description: null, problem: "no-frontmatter" },
    ]);
  });

  it.skipIf(process.getuid?.() === 0)(
    "marks an unreadable SKILL.md and keeps scanning",
    async () => {
      await addSkill("locked", skill("locked", "d"));
      await addSkill("open", skill("open", "Open skill"));
      await chmod(join(root, "locked", "SKILL.md"), 0o000);
      try {
        expect((await scanSkills(root)).skills).toEqual([
          { name: "locked", description: null, problem: "unreadable" },
          { name: "open", description: "Open skill", problem: null },
        ]);
      } finally {
        await chmod(join(root, "locked", "SKILL.md"), 0o600);
      }
    },
  );

  it("counts folders beyond the scan limit", async () => {
    for (let index = 0; index < 201; index++) {
      await mkdir(join(root, `s-${String(index).padStart(3, "0")}`));
    }

    const result = await scanSkills(root);
    expect(result.skills).toHaveLength(200);
    expect(result.omitted).toBe(1);
  });
});

describe("listSkillFiles", () => {
  it.skipIf(process.getuid?.() === 0)(
    "skips folders it cannot read and very deep folders",
    async () => {
      const root = await mkdtemp(join(tmpdir(), "ai-assistant-skill-files-"));
      try {
        await mkdir(join(root, "locked"));
        await writeFile(join(root, "locked", "x"), "x");
        await chmod(join(root, "locked"), 0o000);
        await mkdir(join(root, "a", "b", "c", "d", "e"), { recursive: true });
        await writeFile(join(root, "a", "b", "c", "d", "e", "deep.txt"), "x");
        await writeFile(join(root, "a", "b", "c", "shallow.txt"), "x");
        const outside = await mkdtemp(join(tmpdir(), "ai-assistant-outside-"));
        await writeFile(join(outside, "host.txt"), "x");
        await symlink(outside, join(root, "host"));

        expect(await listSkillFiles(root)).toEqual(["a/b/c/shallow.txt"]);
        await rm(outside, { recursive: true, force: true });
        await chmod(join(root, "locked"), 0o700);
      } finally {
        await rm(root, { recursive: true, force: true });
      }
    },
  );

  it("does not follow linked folders", async () => {
    const root = await mkdtemp(join(tmpdir(), "ai-assistant-skill-files-"));
    const outside = await mkdtemp(join(tmpdir(), "ai-assistant-outside-"));
    try {
      await writeFile(join(outside, "host.txt"), "x");
      await symlink(outside, join(root, "host"));

      expect(await listSkillFiles(root)).toEqual([]);
    } finally {
      await rm(root, { recursive: true, force: true });
      await rm(outside, { recursive: true, force: true });
    }
  });

  it("lists the other files of a skill", async () => {
    const root = await mkdtemp(join(tmpdir(), "ai-assistant-skill-files-"));
    try {
      await mkdir(join(root, "scripts"));
      await writeFile(join(root, "SKILL.md"), "x");
      await writeFile(join(root, "scripts", "run.sh"), "x");
      await writeFile(join(root, "REFERENCE.md"), "x");

      expect(await listSkillFiles(root)).toEqual([
        "REFERENCE.md",
        "scripts/run.sh",
      ]);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});
