import { parse as parseYaml } from "yaml";

const FRONTMATTER = /^\uFEFF?---\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/u;

export type Frontmatter =
  | { ok: true; fields: Record<string, unknown>; body: string }
  | { ok: false; problem: "no-frontmatter"; body: string }
  | { ok: false; problem: "invalid-yaml"; body: string };

export function parseFrontmatter(text: string): Frontmatter {
  const match = FRONTMATTER.exec(text);
  if (match === null)
    return { ok: false, problem: "no-frontmatter", body: text };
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
  return { ok: true, fields: data as Record<string, unknown>, body };
}
