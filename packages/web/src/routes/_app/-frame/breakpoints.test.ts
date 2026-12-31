import { readFileSync } from "node:fs";
import { join } from "node:path";

import { expect, it } from "vite-plus/test";

import { SPLIT_CHAT_COLLAPSED_QUERY, SPLIT_CHAT_QUERY } from "./breakpoints";

it.each([
  ["split", SPLIT_CHAT_QUERY],
  ["split-collapsed", SPLIT_CHAT_COLLAPSED_QUERY],
])("uses the %s breakpoint of the theme", (name, query) => {
  const css = readFileSync(
    join(import.meta.dirname, "../../../globals.css"),
    "utf8",
  );
  const width = new RegExp(`--breakpoint-${name}:\\s*([^;]+);`).exec(css)?.[1];
  expect(width).toBeDefined();
  expect(query).toBe(`(min-width: ${width})`);
});
