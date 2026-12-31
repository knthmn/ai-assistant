import { describe, expect, it } from "vite-plus/test";

import { markdownExcerpt } from "./markdownExcerpt";

describe("markdownExcerpt", () => {
  it("shows the text without its marks", () => {
    expect(
      markdownExcerpt(
        "## Plan\n\n- **Call** the [dentist](https://x.test)\n- `ls`",
      ),
    ).toBe("Plan Call the dentist ls");
  });

  it("leaves out code blocks and tables", () => {
    expect(
      markdownExcerpt(
        "Before\n\n```sh\nrm\n```\n\n| a |\n| - |\n| b |\n\nAfter",
      ),
    ).toBe("Before After");
  });

  it("falls back to the source when nothing else is left", () => {
    expect(markdownExcerpt("```sh\nls\n```")).toBe("```sh\nls\n```");
  });
});
