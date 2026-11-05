import { readFileSync } from "node:fs";
import { join } from "node:path";

import { expect, it } from "vite-plus/test";

import { SPLIT_CHAT_QUERY } from "./breakpoints";

it("uses the split breakpoint of the theme", () => {
  const css = readFileSync(
    join(import.meta.dirname, "../../../globals.css"),
    "utf8",
  );
  const width = /--breakpoint-split:\s*([^;]+);/.exec(css)?.[1];
  expect(width).toBeDefined();
  expect(SPLIT_CHAT_QUERY).toBe(`(min-width: ${width})`);
});
