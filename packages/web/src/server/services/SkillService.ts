import { rm } from "node:fs/promises";
import { join } from "node:path";

import { err, ok, type Result } from "neverthrow";

import type {
  SkillDetailDto,
  SkillListDto,
  SkillSource,
} from "@/definitions/skill.defn";
import type { Cradle } from "@/server/cradle";
import {
  AGENT_SKILLS_VM_DIR,
  APP_SKILLS_VM_DIR,
} from "@/server/sandbox/vmPaths";
import {
  isRealDirectory,
  isSkillDirectoryName,
  listSkillFiles,
  makeRemovable,
  parseSkillFile,
  readSkillFile,
  scanSkills,
  SKILL_FILE,
} from "@/server/skills/skillFiles";

type SkillNotFound = { type: "SKILL_NOT_FOUND" };

export class SkillService {
  constructor(private deps: Pick<Cradle, "paths">) {}

  public async list(): Promise<SkillListDto> {
    const [app, agent] = await Promise.all([
      scanSkills(this.#root("app")),
      scanSkills(this.#root("agent")),
    ]);
    const appNames = new Set(app.skills.map((skill) => skill.name));
    return {
      skills: [
        ...app.skills.map((skill) => ({
          ...skill,
          source: "app" as const,
          path: vmPath("app", skill.name),
        })),
        ...agent.skills.map((skill) => ({
          ...skill,
          problem:
            skill.problem ??
            (appNames.has(skill.name) ? "duplicate-name" : null),
          source: "agent" as const,
          path: vmPath("agent", skill.name),
        })),
      ],
      omitted: app.omitted + agent.omitted,
    };
  }

  public async read(
    source: SkillSource,
    name: string,
  ): Promise<Result<SkillDetailDto, SkillNotFound>> {
    const directory = await this.#directory(source, name);
    if (directory === undefined) return err({ type: "SKILL_NOT_FOUND" });
    const [file, files] = await Promise.all([
      readSkillFile(directory),
      listSkillFiles(directory),
    ]);
    return ok({
      body: file.ok ? parseSkillFile(file.text, name).body : null,
      files,
    });
  }

  public async delete(name: string): Promise<Result<void, SkillNotFound>> {
    const directory = await this.#directory("agent", name);
    if (directory === undefined) return err({ type: "SKILL_NOT_FOUND" });
    await makeRemovable(directory);
    await rm(directory, { recursive: true, force: true });
    return ok(undefined);
  }

  #root(source: SkillSource): string {
    const { paths } = this.deps;
    return source === "app" ? paths.appSkills : paths.sandboxSkills;
  }

  async #directory(
    source: SkillSource,
    name: string,
  ): Promise<string | undefined> {
    if (!isSkillDirectoryName(name)) return undefined;
    const root = this.#root(source);
    if (!(await isRealDirectory(root))) return undefined;
    const directory = join(root, name);
    return (await isRealDirectory(directory)) ? directory : undefined;
  }
}

function vmPath(source: SkillSource, name: string): string {
  return `${source === "app" ? APP_SKILLS_VM_DIR : AGENT_SKILLS_VM_DIR}/${name}/${SKILL_FILE}`;
}
