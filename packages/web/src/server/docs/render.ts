import { parseFrontmatter } from "@/server/markdown/frontmatter";

const PLACEHOLDER = /\{\{\s*([A-Za-z][\w.]*)\s*\}\}/gu;

export type RenderedDoc = {
  title: string;
  description: string;
  order: number | undefined;
  text: string;
};

export class DocError extends Error {
  constructor(path: string, problem: string) {
    super(`${path}: ${problem}`);
    this.name = "DocError";
  }
}

export function placeholderKeys(text: string): string[] {
  return [...text.matchAll(PLACEHOLDER)].map((match) => match[1] ?? "");
}

export function renderDoc(
  path: string,
  source: string,
  values: Readonly<Record<string, string>>,
): RenderedDoc {
  const text = source.replace(PLACEHOLDER, (_, key: string) => {
    const value = Object.hasOwn(values, key) ? values[key] : undefined;
    if (value === undefined) {
      throw new DocError(path, `unknown placeholder {{${key}}}`);
    }
    return value;
  });
  if (text.includes("{{")) {
    throw new DocError(path, "a placeholder is not well formed");
  }
  const frontmatter = parseFrontmatter(text);
  if (!frontmatter.ok) {
    throw new DocError(
      path,
      frontmatter.problem === "no-frontmatter"
        ? "no frontmatter"
        : "the frontmatter is not a valid YAML mapping",
    );
  }
  const { title, description, order } = frontmatter.fields;
  if (typeof title !== "string" || title.trim() === "") {
    throw new DocError(path, "the frontmatter has no title");
  }
  if (typeof description !== "string" || description.trim() === "") {
    throw new DocError(path, "the frontmatter has no description");
  }
  if (order !== undefined && typeof order !== "number") {
    throw new DocError(path, "order is not a number");
  }
  return {
    title: title.trim(),
    description: description.trim(),
    order,
    text,
  };
}
