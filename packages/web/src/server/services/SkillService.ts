import { rm } from "node:fs/promises";
import { join } from "node:path";

import { err, ok, type Result } from "neverthrow";

import type { SkillDetailDto, SkillListDto } from "@/definitions/skill.defn";
import type { Cradle } from "@/server/cradle";
import { AGENT_SKILLS_VM_DIR } from "@/server/sandbox/vmPaths";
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
    const { skills, omitted } = await scanSkills(this.deps.paths.sandboxSkills);
    return {
      skills: skills.map((skill) => ({
        ...skill,
        path: `${AGENT_SKILLS_VM_DIR}/${skill.name}/${SKILL_FILE}`,
      })),
      omitted,
    };
  }

  public async read(
    name: string,
  ): Promise<Result<SkillDetailDto, SkillNotFound>> {
    const directory = await this.#directory(name);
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
    const directory = await this.#directory(name);
    if (directory === undefined) return err({ type: "SKILL_NOT_FOUND" });
    await makeRemovable(directory);
    await rm(directory, { recursive: true, force: true });
    return ok(undefined);
  }

  async #directory(name: string): Promise<string | undefined> {
    if (!isSkillDirectoryName(name)) return undefined;
    const root = this.deps.paths.sandboxSkills;
    if (!(await isRealDirectory(root))) return undefined;
    const directory = join(root, name);
    return (await isRealDirectory(directory)) ? directory : undefined;
  }
}
