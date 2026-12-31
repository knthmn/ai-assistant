import { describe, expect, it } from "vite-plus/test";

import { markdownLines } from "./markdownLines";

describe("markdownLines", () => {
  it("returns the text of each line without the Markdown syntax", () => {
    expect(
      markdownLines(
        "**Paid** the [bill](https://example.com).\nSecond line\n\n- one\n- `two`",
      ),
    ).toEqual(["Paid the bill.", "Second line", "one", "two"]);
  });

  it("keeps table cells, code and image descriptions", () => {
    expect(
      markdownLines(
        "# Title\n\n| a | b |\n| - | - |\n| 1 | 2 |\n\n```\ncode\n```\n\n![scan](https://example.com/a.png)",
      ),
    ).toEqual(["Title", "a b", "1 2", "code", "scan"]);
  });

  it("returns nothing for text without content", () => {
    expect(markdownLines("---")).toEqual([]);
  });
});
