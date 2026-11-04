import { dirname, join, normalize } from "node:path/posix";

import { describe, expect, it } from "vite-plus/test";

import { BUNDLED_DOCS, UNSUPPORTED_DOC_FILES } from "@/server/docs/bundledDocs";
import { docValues } from "@/server/docs/docValues";
import { placeholderKeys, renderDoc } from "@/server/docs/render";

const pages = Object.entries(BUNDLED_DOCS).map(([path, text]) => ({
  path,
  text,
}));

function relativeLinks(path: string, text: string): string[] {
  const prose = text
    .replace(/^(`{3,}|~{3,})[^\n]*\n[\s\S]*?^\1[^\n]*$/gmu, "")
    .replace(/`[^`\n]*`/gu, "");
  return [...prose.matchAll(/\]\(([^)\s]+)\)/gu)]
    .map((match) => match[1] ?? "")
    .filter((target) => !/^(?:[a-z]+:|#)/u.test(target))
    .map((target) =>
      normalize(join(dirname(path), target.split("#")[0] ?? "")),
    );
}

describe("bundled docs", () => {
  it("has an index page", () => {
    expect(BUNDLED_DOCS["index.md"]).toBeDefined();
  });

  it.each(pages)("renders $path", ({ path, text }) => {
    const page = renderDoc(path, text, docValues);
    expect(page.title).not.toBe("");
    expect(page.description).not.toBe("");
  });

  it("uses every doc value", () => {
    const used = new Set(pages.flatMap(({ text }) => placeholderKeys(text)));
    expect(Object.keys(docValues).filter((key) => !used.has(key))).toEqual([]);
  });

  it("links only to files that exist", () => {
    const broken = pages.flatMap(({ path, text }) =>
      relativeLinks(path, text)
        .filter((target) => BUNDLED_DOCS[target] === undefined)
        .map((target) => `${path} -> ${target}`),
    );
    expect(broken).toEqual([]);
  });

  it("links every page from the index", () => {
    const linked = new Set(
      relativeLinks("index.md", BUNDLED_DOCS["index.md"] ?? ""),
    );
    expect(
      pages
        .map(({ path }) => path)
        .filter((path) => path !== "index.md" && !linked.has(path)),
    ).toEqual([]);
  });

  it("has only Markdown pages, because the app installs nothing else", () => {
    expect(UNSUPPORTED_DOC_FILES).toEqual([]);
  });
});
