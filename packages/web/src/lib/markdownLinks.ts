import type { Nodes } from "mdast";

import { parseMarkdown } from "./markdownImages";

export type MarkdownLink = {
  url: string;
  title: string | null;
  domain: string;
};

const WEB_PROTOCOLS: ReadonlySet<string> = new Set(["http:", "https:"]);

function plainText(node: Nodes): string {
  if (node.type === "text" || node.type === "inlineCode") return node.value;
  if ("children" in node) return node.children.map(plainText).join("");
  return "";
}

function bareUrl(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//u, "")
    .replace(/\/+$/u, "");
}

function linkTitle(text: string, url: string, href: string): string | null {
  const title = text.replace(/\s+/gu, " ").trim();
  if (title === "") return null;
  const bare = bareUrl(title);
  return bare === bareUrl(url) || bare === bareUrl(href) ? null : title;
}

function webUrl(value: string): URL | undefined {
  if (!URL.canParse(value)) return undefined;
  const url = new URL(value);
  return WEB_PROTOCOLS.has(url.protocol) && url.hostname !== ""
    ? url
    : undefined;
}

export function markdownLinks(text: string): MarkdownLink[] {
  const definitions = new Map<string, string>();
  const found: (
    | { url: string; text: string }
    | { identifier: string; text: string }
  )[] = [];
  const visit = (node: Nodes) => {
    if (node.type === "link") {
      found.push({ url: node.url, text: plainText(node) });
      return;
    }
    if (node.type === "linkReference") {
      found.push({ identifier: node.identifier, text: plainText(node) });
      return;
    }
    if (node.type === "definition" && !definitions.has(node.identifier)) {
      definitions.set(node.identifier, node.url);
    }
    if ("children" in node) for (const child of node.children) visit(child);
  };
  visit(parseMarkdown(text));

  const links = new Map<string, MarkdownLink>();
  for (const entry of found) {
    const raw = "url" in entry ? entry.url : definitions.get(entry.identifier);
    const url = raw === undefined ? undefined : webUrl(raw);
    if (url === undefined) continue;
    const title = linkTitle(entry.text, raw ?? "", url.href);
    const existing = links.get(url.href);
    if (existing === undefined) {
      links.set(url.href, {
        url: url.href,
        title,
        domain: url.hostname.replace(/^www\./u, ""),
      });
    } else if (existing.title === null && title !== null) {
      existing.title = title;
    }
  }
  return [...links.values()];
}
