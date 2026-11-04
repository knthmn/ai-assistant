import type { Element, ElementContent, Root, RootContent } from "hast";

import { splitMatches } from "@/lib/searchTerms";

const SKIPPED_TAGS = new Set(["code", "pre", "math", "svg", "script", "style"]);

function skipped(node: Element): boolean {
  if (SKIPPED_TAGS.has(node.tagName)) return true;
  const className = node.properties["className"];
  return (
    Array.isArray(className) &&
    className.some(
      (name) => typeof name === "string" && name.startsWith("katex"),
    )
  );
}

type Options = { pattern: RegExp; className: string };

function markText(value: string, options: Options): ElementContent[] {
  const parts = splitMatches(value, options.pattern);
  if (!parts.some((part) => part.match)) return [{ type: "text", value }];
  return parts.map((part) =>
    part.match
      ? {
          type: "element",
          tagName: "mark",
          properties: { className: [options.className], dataSearchMatch: "" },
          children: [{ type: "text", value: part.text }],
        }
      : { type: "text", value: part.text },
  );
}

function markChild<T extends RootContent>(
  child: T,
  options: Options,
): (T | ElementContent)[] {
  if (child.type === "text") return markText(child.value, options);
  if (child.type === "element" && !skipped(child)) {
    child.children = child.children.flatMap((grandchild) =>
      markChild(grandchild, options),
    );
  }
  return [child];
}

export function rehypeSearchMatches(options: Options) {
  return (tree: Root) => {
    tree.children = tree.children.flatMap((child) => markChild(child, options));
  };
}
