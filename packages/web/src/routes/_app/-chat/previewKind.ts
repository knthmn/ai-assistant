import {
  attachmentKind,
  isInlineImage,
  isInlineMedia,
} from "@/definitions/attachment.defn";

export type PreviewKind =
  | "image"
  | "video"
  | "audio"
  | "pdf"
  | "text"
  | "other";

export const CODE_LANGUAGES = [
  "c",
  "cpp",
  "css",
  "diff",
  "go",
  "html",
  "java",
  "javascript",
  "json",
  "jsx",
  "markdown",
  "python",
  "rust",
  "shellscript",
  "sql",
  "toml",
  "tsx",
  "typescript",
  "xml",
  "yaml",
] as const;
export type CodeLanguage = (typeof CODE_LANGUAGES)[number];

const LANGUAGE_EXTENSIONS: ReadonlyMap<string, CodeLanguage> = new Map([
  ["c", "c"],
  ["h", "c"],
  ["cc", "cpp"],
  ["cpp", "cpp"],
  ["cxx", "cpp"],
  ["hpp", "cpp"],
  ["css", "css"],
  ["diff", "diff"],
  ["patch", "diff"],
  ["go", "go"],
  ["htm", "html"],
  ["html", "html"],
  ["java", "java"],
  ["js", "javascript"],
  ["mjs", "javascript"],
  ["cjs", "javascript"],
  ["json", "json"],
  ["jsonl", "json"],
  ["ndjson", "json"],
  ["jsx", "jsx"],
  ["md", "markdown"],
  ["markdown", "markdown"],
  ["py", "python"],
  ["rs", "rust"],
  ["sh", "shellscript"],
  ["bash", "shellscript"],
  ["zsh", "shellscript"],
  ["sql", "sql"],
  ["toml", "toml"],
  ["tsx", "tsx"],
  ["ts", "typescript"],
  ["mts", "typescript"],
  ["cts", "typescript"],
  ["xml", "xml"],
  ["svg", "xml"],
  ["yaml", "yaml"],
  ["yml", "yaml"],
]);

const PLAIN_TEXT_EXTENSIONS: ReadonlySet<string> = new Set([
  "txt",
  "log",
  "csv",
  "tsv",
  "ini",
  "cfg",
  "conf",
]);

function extensionOf(name: string): string | undefined {
  const dot = name.lastIndexOf(".");
  return dot > 0 ? name.slice(dot + 1).toLowerCase() : undefined;
}

export function codeLanguage(name: string): CodeLanguage | undefined {
  const extension = extensionOf(name);
  return extension === undefined
    ? undefined
    : LANGUAGE_EXTENSIONS.get(extension);
}

function isTextName(name: string): boolean {
  const extension = extensionOf(name);
  return (
    extension !== undefined &&
    (LANGUAGE_EXTENSIONS.has(extension) || PLAIN_TEXT_EXTENSIONS.has(extension))
  );
}

export function previewKind(file: {
  mediaType: string;
  name: string;
}): PreviewKind {
  const { mediaType, name } = file;
  if (isInlineImage(mediaType)) return "image";
  if (isInlineMedia(mediaType)) {
    return mediaType.startsWith("video/") ? "video" : "audio";
  }
  const kind = attachmentKind(mediaType);
  if (kind === "pdf") return "pdf";
  if (kind === "text" || isTextName(name)) return "text";
  return "other";
}
