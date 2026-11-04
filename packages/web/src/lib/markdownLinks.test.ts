import { describe, expect, it } from "vite-plus/test";

import { markdownLinks } from "@/lib/markdownLinks";

describe("markdownLinks", () => {
  it("lists Markdown links with their text as the title", () => {
    expect(
      markdownLinks(
        "Read [the guide](https://example.com/guide) and [ref][docs].\n\n[docs]: https://docs.example.org/start",
      ),
    ).toEqual([
      {
        url: "https://example.com/guide",
        title: "the guide",
        domain: "example.com",
      },
      {
        url: "https://docs.example.org/start",
        title: "ref",
        domain: "docs.example.org",
      },
    ]);
  });

  it("lists autolinks and literal URLs without a title", () => {
    expect(
      markdownLinks(
        "See <https://example.com/a>, https://www.example.org and www.example.net/b.",
      ),
    ).toEqual([
      { url: "https://example.com/a", title: null, domain: "example.com" },
      { url: "https://www.example.org/", title: null, domain: "example.org" },
      { url: "http://www.example.net/b", title: null, domain: "example.net" },
    ]);
  });

  it("ignores links in code and math, and other protocols", () => {
    expect(
      markdownLinks(
        "`https://example.com/code`\n\n```\nhttps://example.com/block\n```\n\n$$\nhttps://example.com/math\n$$\n\n[mail](mailto:a@example.com) [script](javascript:alert(1)) [file](report.pdf) a@example.com",
      ),
    ).toEqual([]);
  });

  it("keeps one row per URL and the first title it finds", () => {
    expect(
      markdownLinks(
        "https://example.com/x then [Example](https://example.com/x) and [Other](https://example.com/x)",
      ),
    ).toEqual([
      { url: "https://example.com/x", title: "Example", domain: "example.com" },
    ]);
  });

  it("drops a title that repeats the URL", () => {
    expect(
      markdownLinks(
        "[example.com/x/](https://example.com/x) [](https://a.test)",
      ),
    ).toEqual([
      { url: "https://example.com/x", title: null, domain: "example.com" },
      { url: "https://a.test/", title: null, domain: "a.test" },
    ]);
  });
});
