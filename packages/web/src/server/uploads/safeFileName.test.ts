import { describe, expect, it } from "vite-plus/test";

import { safeFileName } from "@/server/uploads/safeFileName";

describe("safeFileName", () => {
  it.each([
    ["report.pdf", "report.pdf"],
    ["../../etc/passwd", "passwd"],
    ["C:\\Users\\me\\photo.jpg", "photo.jpg"],
    ["  spaced.txt  ", "spaced.txt"],
    ["line\nbreak\u0000.txt", "line_break_.txt"],
    ["", "file"],
    [".", "file"],
    ["..", "file"],
    ["dir/", "file"],
  ])("turns %j into %j", (name, expected) => {
    expect(safeFileName(name)).toBe(expected);
  });

  it("shortens a long name and keeps the extension", () => {
    const name = safeFileName(`${"a".repeat(300)}.pdf`);

    expect(name).toHaveLength(200);
    expect(name.endsWith("a.pdf")).toBe(true);
  });

  it("limits a name with multibyte characters by its UTF-8 length", () => {
    const name = safeFileName(`${"写".repeat(100)}.pdf`);

    expect(new TextEncoder().encode(name).byteLength).toBeLessThanOrEqual(200);
    expect(name).toBe(`${"写".repeat(65)}.pdf`);
  });
});
