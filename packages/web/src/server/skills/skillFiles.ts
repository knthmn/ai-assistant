import { constants } from "node:fs";
import { chmod, lstat, open, readdir } from "node:fs/promises";
import { join } from "node:path";

import { parse as parseYaml } from "yaml";

import {
  SKILL_DESCRIPTION_MAX_LENGTH,
  SKILL_FILE_MAX_BYTES,
  SKILL_NAME_MAX_LENGTH,
  SKILL_NAME_PATTERN,
  type SkillProblem,
} from "@/definitions/skill.defn";

export const SKILL_FILE = "SKILL.md";
const FRONTMATTER_MAX_BYTES = 32 * 1024;
const SKILLS_SCANNED_MAX = 200;
const FILES_LISTED_MAX = 200;
const FILE_DEPTH_MAX = 4;
const OPEN_FLAGS =
  constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK;

type ScannedSkill = {
  name: string;
  description: string | null;
  problem: SkillProblem | null;
};

type ParsedSkill =
  | { ok: true; description: string; body: string }
  | { ok: false; problem: SkillProblem; body: string };

type SkillFileRead =
  | { ok: true; text: string }
  | { ok: false; problem: SkillProblem };

export function isSkillDirectoryName(name: string): boolean {
  return (
    name !== "" &&
    !name.startsWith(".") &&
    !name.includes("/") &&
    !name.includes("\\") &&
    !name.includes("\0")
  );
}

function isValidSkillName(name: string): boolean {
  return name.length <= SKILL_NAME_MAX_LENGTH && SKILL_NAME_PATTERN.test(name);
}

export async function isRealDirectory(path: string): Promise<boolean> {
  try {
    return (await lstat(path)).isDirectory();
  } catch {
    return false;
  }
}

export async function scanSkills(
  root: string,
): Promise<{ skills: ScannedSkill[]; omitted: number }> {
  if (!(await isRealDirectory(root))) return { skills: [], omitted: 0 };
  let entries;
  try {
    entries = await readdir(root, { withFileTypes: true });
  } catch {
    return { skills: [], omitted: 0 };
  }
  const directories = entries
    .filter((entry) => entry.isDirectory() && isSkillDirectoryName(entry.name))
    .map((entry) => entry.name)
    .sort();
  const scanned = directories.slice(0, SKILLS_SCANNED_MAX);
  const skills = await Promise.all(
    scanned.map((name) => scanSkill(join(root, name), name)),
  );
  return { skills, omitted: directories.length - scanned.length };
}

async function scanSkill(
  directory: string,
  name: string,
): Promise<ScannedSkill> {
  if (!isValidSkillName(name)) {
    return { name, description: null, problem: "invalid-name" };
  }
  const file = await readSkillFile(directory, FRONTMATTER_MAX_BYTES);
  if (!file.ok) return { name, description: null, problem: file.problem };
  const parsed = parseSkillFile(file.text, name);
  return parsed.ok
    ? { name, description: parsed.description, problem: null }
    : { name, description: null, problem: parsed.problem };
}

export async function readSkillFile(
  directory: string,
  maxBytes = SKILL_FILE_MAX_BYTES,
): Promise<SkillFileRead> {
  try {
    const path = join(directory, SKILL_FILE);
    let info;
    try {
      info = await lstat(path);
    } catch (error) {
      if (isNotFound(error)) return { ok: false, problem: "missing-file" };
      throw error;
    }
    if (!info.isFile()) return { ok: false, problem: "not-a-file" };
    if (info.size > SKILL_FILE_MAX_BYTES) {
      return { ok: false, problem: "too-large" };
    }
    const handle = await open(path, OPEN_FLAGS);
    try {
      const buffer = Buffer.alloc(Math.min(maxBytes, info.size));
      const { bytesRead } = await handle.read(buffer, 0, buffer.length, 0);
      return {
        ok: true,
        text: buffer.subarray(0, bytesRead).toString("utf8"),
      };
    } finally {
      await handle.close();
    }
  } catch {
    return { ok: false, problem: "unreadable" };
  }
}

export function parseSkillFile(text: string, directory: string): ParsedSkill {
  const match = /^\uFEFF?---\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/u.exec(
    text,
  );
  if (match === null) {
    return { ok: false, problem: "no-frontmatter", body: text };
  }
  const body = text.slice(match[0].length);
  let data: unknown;
  try {
    data = parseYaml(match[1] ?? "");
  } catch {
    return { ok: false, problem: "invalid-yaml", body };
  }
  if (typeof data !== "object" || data === null || Array.isArray(data)) {
    return { ok: false, problem: "invalid-yaml", body };
  }
  const fields = data as Record<string, unknown>;
  const name = fields["name"];
  const description = fields["description"];
  if (typeof name !== "string" || name === "") {
    return { ok: false, problem: "missing-name", body };
  }
  if (!isValidSkillName(name)) {
    return { ok: false, problem: "invalid-name", body };
  }
  if (name !== directory) return { ok: false, problem: "name-mismatch", body };
  if (typeof description !== "string" || description.trim() === "") {
    return { ok: false, problem: "missing-description", body };
  }
  if (description.length > SKILL_DESCRIPTION_MAX_LENGTH) {
    return { ok: false, problem: "long-description", body };
  }
  return { ok: true, description: description.trim(), body };
}

export async function listSkillFiles(directory: string): Promise<string[]> {
  const files: string[] = [];
  async function walk(relative: string, depth: number) {
    if (files.length >= FILES_LISTED_MAX || depth > FILE_DEPTH_MAX) return;
    let entries;
    try {
      entries = await readdir(join(directory, relative), {
        withFileTypes: true,
      });
    } catch {
      return;
    }
    for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
      if (files.length >= FILES_LISTED_MAX) return;
      const path = relative === "" ? entry.name : `${relative}/${entry.name}`;
      if (entry.isDirectory()) await walk(path, depth + 1);
      else if (entry.isFile() && path !== SKILL_FILE) files.push(path);
    }
  }
  await walk("", 1);
  return files;
}

function isNotFound(error: unknown): boolean {
  return (
    error instanceof Error &&
    "code" in error &&
    (error.code === "ENOENT" || error.code === "ENOTDIR")
  );
}

export async function makeRemovable(directory: string): Promise<void> {
  const info = await lstat(directory);
  if (!info.isDirectory()) return;
  if ((info.mode & 0o700) !== 0o700) await chmod(directory, 0o700);
  const entries = await readdir(directory, { withFileTypes: true });
  for (const entry of entries) {
    if (entry.isDirectory()) await makeRemovable(join(directory, entry.name));
  }
}
