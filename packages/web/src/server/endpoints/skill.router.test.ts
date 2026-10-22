import { mkdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { call } from "@orpc/server";
import { afterEach, describe, expect, it } from "vite-plus/test";

import { skillRouter } from "@/server/endpoints/skill.router";
import { useTestDependencies } from "@/server/testUtils";

describe("skillRouter", () => {
  const { getContainer, signedInHeaders } = useTestDependencies();

  afterEach(async () => {
    await rm(getContainer().cradle.paths.sandboxSkills, {
      recursive: true,
      force: true,
    });
  });

  function context() {
    return {
      context: { headers: signedInHeaders(), cradle: getContainer().cradle },
    };
  }

  async function addSkill(name: string) {
    const directory = join(getContainer().cradle.paths.sandboxSkills, name);
    await mkdir(directory, { recursive: true });
    await writeFile(
      join(directory, "SKILL.md"),
      `---\nname: ${name}\ndescription: Do ${name}\n---\nBody`,
    );
  }

  it("lists, reads and deletes skills", async () => {
    await addSkill("weather");

    expect(await call(skillRouter.list, undefined, context())).toMatchObject({
      skills: [{ name: "weather", source: "agent", description: "Do weather" }],
      omitted: 0,
    });
    expect(
      await call(
        skillRouter.read,
        { source: "agent", name: "weather" },
        context(),
      ),
    ).toEqual({ body: "Body", files: [] });
    await call(skillRouter.delete, { name: "weather" }, context());
    expect(await call(skillRouter.list, undefined, context())).toEqual({
      skills: [],
      omitted: 0,
    });
  });

  it("maps a missing skill to 404", async () => {
    await expect(
      call(skillRouter.delete, { name: "missing" }, context()),
    ).rejects.toMatchObject({ code: "SKILL_NOT_FOUND", status: 404 });
    await expect(
      call(skillRouter.read, { source: "app", name: "missing" }, context()),
    ).rejects.toMatchObject({ code: "SKILL_NOT_FOUND", status: 404 });
  });

  it("rejects signed-out access", async () => {
    await expect(
      call(skillRouter.list, undefined, {
        context: { headers: new Headers(), cradle: getContainer().cradle },
      }),
    ).rejects.toMatchObject({ code: "UNAUTHORIZED", status: 401 });
  });
});
