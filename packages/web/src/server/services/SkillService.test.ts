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
    await rm(paths.appSkills, { recursive: true, force: true });
    await mkdir(paths.appSkills, { recursive: true });
  });

  async function addSkill(
    source: "app" | "agent",
    name: string,
    description: string,
    extra: Record<string, string> = {},
  ) {
    const { paths } = getContainer().cradle;
    const directory = join(
      source === "app" ? paths.appSkills : paths.sandboxSkills,
      name,
    );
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

  it("lists app skills first, with VM paths", async () => {
    await addSkill("agent", "weather", "Check the weather");
    await addSkill("app", "secrets", "Use secrets");

    expect((await getContainer().cradle.skill.list()).skills).toEqual([
      {
        name: "secrets",
        source: "app",
        description: "Use secrets",
        path: "/app/skills/secrets/SKILL.md",
        problem: null,
      },
      {
        name: "weather",
        source: "agent",
        description: "Check the weather",
        path: "/persist/skills/weather/SKILL.md",
        problem: null,
      },
    ]);
  });

  it("flags an agent skill with the name of an app skill", async () => {
    await addSkill("agent", "secrets", "My secrets");
    await addSkill("app", "secrets", "Use secrets");

    expect(
      (await getContainer().cradle.skill.list()).skills.map((skill) => [
        skill.source,
        skill.problem,
      ]),
    ).toEqual([
      ["app", null],
      ["agent", "duplicate-name"],
    ]);
  });

  it("reads the body and the other files", async () => {
    await addSkill("agent", "weather", "Check the weather", {
      "scripts/forecast.sh": "curl wttr.in",
    });

    expect(
      (
        await getContainer().cradle.skill.read("agent", "weather")
      )._unsafeUnwrap(),
    ).toEqual({ body: "# Steps\n", files: ["scripts/forecast.sh"] });
    expect(
      (
        await getContainer().cradle.skill.read("app", "weather")
      )._unsafeUnwrapErr(),
    ).toEqual({ type: "SKILL_NOT_FOUND" });
    expect(
      (
        await getContainer().cradle.skill.read("agent", "../weather")
      )._unsafeUnwrapErr(),
    ).toEqual({ type: "SKILL_NOT_FOUND" });
  });

  it("has no body for a skill without a readable SKILL.md", async () => {
    const { paths, skill } = getContainer().cradle;
    await mkdir(join(paths.sandboxSkills, "empty"), { recursive: true });

    expect((await skill.read("agent", "empty"))._unsafeUnwrap()).toEqual({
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

      expect((await skill.read("agent", "link")).isErr()).toBe(true);
      expect((await skill.delete("link")).isErr()).toBe(true);

      await rm(paths.sandboxSkills, { recursive: true, force: true });
      await symlink(outside, paths.sandboxSkills);
      expect((await skill.read("agent", "target")).isErr()).toBe(true);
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
    "deletes an agent skill the app cannot read",
    async () => {
      await addSkill("agent", "locked", "Locked", { "scripts/run.sh": "x" });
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
      await addSkill("agent", "linked", "Linked");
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
    await addSkill("app", "secrets", "Use secrets");

    const list = await skill.list();
    expect(list.skills).toHaveLength(201);
    expect(list.omitted).toBe(1);
  });

  it("deletes agent skills only", async () => {
    await addSkill("agent", "weather", "Check the weather", {
      "scripts/forecast.sh": "curl wttr.in",
    });
    await addSkill("app", "secrets", "Use secrets");
    const { skill, paths } = getContainer().cradle;

    expect((await skill.delete("weather")).isOk()).toBe(true);
    await expect(stat(join(paths.sandboxSkills, "weather"))).rejects.toThrow();
    expect((await skill.delete("weather"))._unsafeUnwrapErr()).toEqual({
      type: "SKILL_NOT_FOUND",
    });
    expect((await skill.delete("secrets"))._unsafeUnwrapErr()).toEqual({
      type: "SKILL_NOT_FOUND",
    });
    expect((await skill.delete("..")).isErr()).toBe(true);
    expect((await stat(join(paths.appSkills, "secrets"))).isDirectory()).toBe(
      true,
    );
  });
});
