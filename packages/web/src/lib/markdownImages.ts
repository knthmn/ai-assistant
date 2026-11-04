import type { Nodes, Root } from "mdast";
import { fromMarkdown } from "mdast-util-from-markdown";
import { gfmFromMarkdown } from "mdast-util-gfm";
import { mathFromMarkdown } from "mdast-util-math";
import { gfm } from "micromark-extension-gfm";
import { math } from "micromark-extension-math";

import { isInlineImage } from "@/definitions/attachment.defn";

export const MATH_OPTIONS = { singleDollarTextMath: false } as const;

export function parseMarkdown(text: string): Root {
  return fromMarkdown(text, {
    extensions: [gfm(), math(MATH_OPTIONS)],
    mdastExtensions: [gfmFromMarkdown(), mathFromMarkdown()],
  });
}

export function imageSources(text: string): string[] {
  const tree = parseMarkdown(text);
  const definitions = new Map<string, string>();
  const references: (string | { identifier: string })[] = [];
  const visit = (node: Nodes) => {
    if (node.type === "image") references.push(node.url);
    if (node.type === "imageReference") {
      references.push({ identifier: node.identifier });
    }
    if (node.type === "definition" && !definitions.has(node.identifier)) {
      definitions.set(node.identifier, node.url);
    }
    if ("children" in node) for (const child of node.children) visit(child);
  };
  visit(tree);
  return references.flatMap((reference) => {
    if (typeof reference === "string") return [reference];
    const url = definitions.get(reference.identifier);
    return url === undefined ? [] : [url];
  });
}

export function imageFileName(source: string): string {
  return decodeName(source).normalize("NFC");
}

function decodeName(source: string): string {
  try {
    return decodeURIComponent(source);
  } catch {
    return source;
  }
}

export function findImageFile<T extends { name: string }>(
  files: readonly T[],
  source: string,
): T | undefined {
  const name = imageFileName(source);
  return files.find((file) => file.name === name);
}

export function filesOutsideText<
  T extends { id: string; name: string; mediaType: string },
>(text: string, files: T[]): T[] {
  if (files.length === 0) return files;
  const shown = new Set(
    imageSources(text).flatMap((source) => {
      const file = findImageFile(files, source);
      return file !== undefined && isInlineImage(file.mediaType)
        ? [file.id]
        : [];
    }),
  );
  return files.filter((file) => !shown.has(file.id));
}
