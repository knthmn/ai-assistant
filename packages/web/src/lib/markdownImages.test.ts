import { describe, expect, it } from "vite-plus/test";

import {
  filesOutsideText,
  findImageFile,
  imageSources,
} from "@/lib/markdownImages";

describe("imageSources", () => {
  it("lists images and image references", () => {
    expect(
      imageSources(
        "![a](a.png) text ![b][ref] `![c](c.png)`\n\n[ref]: b%20c.png",
      ),
    ).toEqual(["a.png", "b%20c.png"]);
  });

  it("ignores images in code and math", () => {
    expect(
      imageSources("```\n![a](a.png)\n```\n\n$$\n![b](b.png)\n$$"),
    ).toEqual([]);
  });
});

describe("findImageFile", () => {
  it("matches the decoded file name", () => {
    const files = [{ name: "b c.png" }, { name: "a.png" }];

    expect(findImageFile(files, "b%20c.png")).toBe(files[0]);
    expect(findImageFile(files, "a.png")).toBe(files[1]);
    expect(findImageFile(files, "missing.png")).toBeUndefined();
  });

  it("matches a decomposed name to the stored composed name", () => {
    const files = [{ name: "caf\u00e9.png" }];

    expect(findImageFile(files, "cafe\u0301.png")).toBe(files[0]);
  });
});

describe("filesOutsideText", () => {
  it("keeps only files that the text does not show as images", () => {
    const image = { id: "1", name: "map.png", mediaType: "image/png" };
    const notes = { id: "2", name: "notes.txt", mediaType: "text/plain" };
    const other = { id: "3", name: "other.png", mediaType: "image/png" };

    expect(
      filesOutsideText("![Map](map.png) ![Notes](notes.txt)", [
        image,
        notes,
        other,
      ]),
    ).toEqual([notes, other]);
  });
});
