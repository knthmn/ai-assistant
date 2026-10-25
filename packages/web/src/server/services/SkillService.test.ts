import {
  chmod,
  mkdir,
  mkdtemp,
  rm,
  stat,
  symlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, describe, expect, it } from "vite-plus/test";

import { useTestDependencies } from "@/server/testUtils";

describe("SkillService", () => {
  const { getContainer } = useTestDependencies();

  afterEach(async () => {
    const { paths } = getContainer().cradle;
    await rm(paths.sandboxSkills, { recursive: true, force: true });
  });

  async function addSkill(
    name: string,
    description: string,
    extra: Record<string, string> = {},
  ) {
    const { paths } = getContainer().cradle;
    const directory = join(paths.sandboxSkills, name);
    await mkdir(directory, { recursive: true });
    await writeFile(
      join(directory, "SKILL.md"),
      `---\nname: ${name}\ndescription: ${description}\n---\n# Steps\n`,
    );
    for (const [file, content] of Object.entries(extra)) {
      await mkdir(join(directory, file, ".."), { recursive: true });
      await writeFile(join(directory, file), content);
    }
  }

  it("lists skills with VM paths", async () => {
    await addSkill("weather", "Check the weather");
    await addSkill("secrets", "Use secrets");

    expect((await getContainer().cradle.skill.list()).skills).toEqual([
      {
        name: "secrets",
        description: "Use secrets",
        path: "/persist/skills/secrets/SKILL.md",
        problem: null,
      },
      {
        name: "weather",
        description: "Check the weather",
        path: "/persist/skills/weather/SKILL.md",
        problem: null,
      },
    ]);
  });

  it("reads the body and the other files", async () => {
    await addSkill("weather", "Check the weather", {
      "scripts/forecast.sh": "curl wttr.in",
    });

    expect(
      (await getContainer().cradle.skill.read("weather"))._unsafeUnwrap(),
    ).toEqual({ body: "# Steps\n", files: ["scripts/forecast.sh"] });
    expect(
      (await getContainer().cradle.skill.read("forecast"))._unsafeUnwrapErr(),
    ).toEqual({ type: "SKILL_NOT_FOUND" });
    expect(
      (await getContainer().cradle.skill.read("../weather"))._unsafeUnwrapErr(),
    ).toEqual({ type: "SKILL_NOT_FOUND" });
  });

  it("has no body for a skill without a readable SKILL.md", async () => {
    const { paths, skill } = getContainer().cradle;
    await mkdir(join(paths.sandboxSkills, "empty"), { recursive: true });

    expect((await skill.read("empty"))._unsafeUnwrap()).toEqual({
      body: null,
      files: [],
    });
  });

  it("does not read or delete through symbolic links", async () => {
    const { paths, skill } = getContainer().cradle;
    const outside = await mkdtemp(join(tmpdir(), "ai-assistant-outside-"));
    try {
      await mkdir(join(outside, "target"), { recursive: true });
      await writeFile(join(outside, "target", "SKILL.md"), "host file");
      await mkdir(paths.sandboxSkills, { recursive: true });
      await symlink(join(outside, "target"), join(paths.sandboxSkills, "link"));

      expect((await skill.read("link")).isErr()).toBe(true);
      expect((await skill.delete("link")).isErr()).toBe(true);

      await rm(paths.sandboxSkills, { recursive: true, force: true });
      await symlink(outside, paths.sandboxSkills);
      expect((await skill.read("target")).isErr()).toBe(true);
      expect((await skill.delete("target")).isErr()).toBe(true);
      expect((await skill.list()).skills).toEqual([]);
      expect((await stat(join(outside, "target", "SKILL.md"))).isFile()).toBe(
        true,
      );
    } finally {
      await rm(paths.sandboxSkills, { force: true, recursive: true });
      await rm(outside, { recursive: true, force: true });
    }
  });

  it.skipIf(process.getuid?.() === 0)(
    "deletes a skill the app cannot read",
    async () => {
      await addSkill("locked", "Locked", { "scripts/run.sh": "x" });
      const { paths, skill } = getContainer().cradle;
      await chmod(join(paths.sandboxSkills, "locked", "scripts"), 0o000);
      await chmod(join(paths.sandboxSkills, "locked"), 0o000);

      expect((await skill.delete("locked")).isOk()).toBe(true);
      await expect(stat(join(paths.sandboxSkills, "locked"))).rejects.toThrow();
    },
  );

  it("does not change permissions through a linked folder when it deletes", async () => {
    const { paths, skill } = getContainer().cradle;
    const outside = await mkdtemp(join(tmpdir(), "ai-assistant-outside-"));
    try {
      await chmod(outside, 0o755);
      await addSkill("linked", "Linked");
      await symlink(outside, join(paths.sandboxSkills, "linked", "host"));

      expect((await skill.delete("linked")).isOk()).toBe(true);
      expect((await stat(outside)).mode & 0o777).toBe(0o755);
    } finally {
      await rm(outside, { recursive: true, force: true });
    }
  });

  it("counts skill folders beyond the scan limit", async () => {
    const { paths, skill } = getContainer().cradle;
    for (let index = 0; index < 201; index++) {
      await mkdir(
        join(paths.sandboxSkills, `s-${String(index).padStart(3, "0")}`),
        {
          recursive: true,
        },
      );
    }

    const list = await skill.list();
    expect(list.skills).toHaveLength(200);
    expect(list.omitted).toBe(1);
  });

  it("deletes skills", async () => {
    await addSkill("weather", "Check the weather", {
      "scripts/forecast.sh": "curl wttr.in",
    });
    const { skill, paths } = getContainer().cradle;

    expect((await skill.delete("weather")).isOk()).toBe(true);
    await expect(stat(join(paths.sandboxSkills, "weather"))).rejects.toThrow();
    expect((await skill.delete("weather"))._unsafeUnwrapErr()).toEqual({
      type: "SKILL_NOT_FOUND",
    });
    expect((await skill.delete("..")).isErr()).toBe(true);
  });
});
