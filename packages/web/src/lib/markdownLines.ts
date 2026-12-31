import type { Nodes } from "mdast";

import { parseMarkdown } from "@/lib/markdownImages";

function inlineText(node: Nodes): string {
  if (node.type === "html") return "";
  if (node.type === "break") return "\n";
  if (node.type === "image" || node.type === "imageReference") {
    return node.alt ?? "";
  }
  if ("value" in node) return node.value;
  return "children" in node ? node.children.map(inlineText).join("") : "";
}

function blockTexts(node: Nodes): string[] {
  switch (node.type) {
    case "paragraph":
    case "heading":
      return [inlineText(node)];
    case "tableRow":
      return [node.children.map(inlineText).join(" ")];
    case "code":
    case "math":
      return [node.value];
    default:
      return "children" in node ? node.children.flatMap(blockTexts) : [];
  }
}

export function markdownLines(text: string): string[] {
  return blockTexts(parseMarkdown(text))
    .flatMap((block) => block.split("\n"))
    .map((line) => line.trim())
    .filter((line) => line !== "");
}
