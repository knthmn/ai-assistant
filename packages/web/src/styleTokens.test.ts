import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";

import { describe, expect, it } from "vite-plus/test";

const root = import.meta.dirname;

const PALETTE_CLASS =
  /(?<![\w-])(?:[\w-]+:)*(?:bg|text|border|ring|outline|from|via|to|fill|stroke|decoration|divide|shadow|placeholder|caret|accent)-(?:(?:red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose|slate|gray|zinc|neutral|stone)-\d{2,3}|black|white)(?:\/\d+)?(?![\w-])/g;

const ALLOWED = new Map([
  ["routes/_app/-browser/BrowserPanel.tsx", ["bg-black"]],
]);

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return sourceFiles(path);
    return /\.tsx?$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name)
      ? [path]
      : [];
  });
}

describe("style tokens", () => {
  it("uses theme tokens instead of Tailwind palette colors", () => {
    const found = sourceFiles(root).flatMap((path) => {
      const file = relative(root, path);
      const allowed = ALLOWED.get(file) ?? [];
      return [...readFileSync(path, "utf8").matchAll(PALETTE_CLASS)]
        .map(([match]) => match)
        .filter((match) => !allowed.includes(match))
        .map((match) => `${file}: ${match}`);
    });

    expect(found).toEqual([]);
  });
});
