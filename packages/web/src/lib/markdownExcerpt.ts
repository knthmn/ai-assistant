import type { Nodes } from "mdast";

import { parseMarkdown } from "./markdownImages";

const SKIPPED: ReadonlySet<Nodes["type"]> = new Set([
  "code",
  "definition",
  "html",
  "table",
  "thematicBreak",
]);
const CONTAINERS: ReadonlySet<Nodes["type"]> = new Set([
  "blockquote",
  "list",
  "listItem",
  "root",
]);

function visibleText(node: Nodes): string {
  if (SKIPPED.has(node.type)) return "";
  if (node.type === "break") return " ";
  if (node.type === "image") return node.alt ?? "";
  if ("value" in node) return node.value;
  if (!("children" in node)) return "";
  return node.children
    .map(visibleText)
    .join(CONTAINERS.has(node.type) ? " " : "");
}

export function markdownExcerpt(text: string): string {
  const visible = visibleText(parseMarkdown(text)).replace(/\s+/gu, " ").trim();
  return visible === "" ? text : visible;
}
