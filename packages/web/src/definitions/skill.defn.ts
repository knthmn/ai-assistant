import * as z from "zod";

export const SKILL_NAME_MAX_LENGTH = 64;
export const SKILL_DESCRIPTION_MAX_LENGTH = 1024;
export const SKILL_NAME_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
export const SKILL_FILE_MAX_BYTES = 256 * 1024;

export const skillSources = ["app", "agent"] as const;
export const SkillSource = z.enum(skillSources);
export type SkillSource = z.infer<typeof SkillSource>;

export const skillProblems = [
  "missing-file",
  "not-a-file",
  "too-large",
  "no-frontmatter",
  "invalid-yaml",
  "missing-name",
  "invalid-name",
  "name-mismatch",
  "missing-description",
  "long-description",
  "duplicate-name",
  "unreadable",
] as const;
export const SkillProblem = z.enum(skillProblems);
export type SkillProblem = z.infer<typeof SkillProblem>;

export const SkillDto = z.object({
  name: z.string(),
  source: SkillSource,
  description: z.string().nullable(),
  path: z.string(),
  problem: SkillProblem.nullable(),
});
export type SkillDto = z.infer<typeof SkillDto>;

export const SkillListDto = z.object({
  skills: z.array(SkillDto),
  omitted: z.int(),
});
export type SkillListDto = z.infer<typeof SkillListDto>;

export const SkillDetailDto = z.object({
  body: z.string().nullable(),
  files: z.array(z.string()),
});
export type SkillDetailDto = z.infer<typeof SkillDetailDto>;

export const SkillReadInput = z.object({
  source: SkillSource,
  name: z.string().min(1).max(255),
});
export type SkillReadInput = z.infer<typeof SkillReadInput>;

export const SkillDeleteInput = z.object({
  name: z.string().min(1).max(255),
});
export type SkillDeleteInput = z.infer<typeof SkillDeleteInput>;
