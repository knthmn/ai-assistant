import { describe, expect, it } from "vite-plus/test";

import { highlightTerms, matchPattern, splitMatches } from "@/lib/searchTerms";

describe("highlightTerms", () => {
  it("keeps the terms that the server searches for", () => {
    expect(highlightTerms(" a 田中  dentist dentist ")).toEqual([
      "dentist",
      "田中",
    ]);
    expect(highlightTerms("a")).toEqual(["a"]);
    expect(highlightTerms("   ")).toEqual([]);
  });
});

describe("splitMatches", () => {
  it("splits text at matches of any term, ignoring case", () => {
    const pattern = matchPattern(["dent", "dentist"]);
    if (pattern === undefined) throw new Error("no pattern");

    expect(splitMatches("A DENTIST, a dent.", pattern)).toEqual([
      { text: "A ", match: false },
      { text: "DENTIST", match: true },
      { text: ", a ", match: false },
      { text: "dent", match: true },
      { text: ".", match: false },
    ]);
  });

  it("treats regular expression characters as text", () => {
    const pattern = matchPattern(["a.b", "(x)", "c-d/e", "[f]{2}\\"]);
    if (pattern === undefined) throw new Error("no pattern");

    expect(splitMatches("axb a.b (x) c-d/e [f]{2}\\", pattern)).toEqual([
      { text: "axb ", match: false },
      { text: "a.b", match: true },
      { text: " ", match: false },
      { text: "(x)", match: true },
      { text: " ", match: false },
      { text: "c-d/e", match: true },
      { text: " ", match: false },
      { text: "[f]{2}\\", match: true },
    ]);
  });

  it("has no pattern without terms", () => {
    expect(matchPattern([])).toBeUndefined();
  });
});
