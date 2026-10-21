import { describe, expect, it } from "vite-plus/test";

import { formatSize } from "@/server/uploads/formatSize";

describe("formatSize", () => {
  it.each([
    [0, "0 B"],
    [1023, "1023 B"],
    [1024, "1.0 KB"],
    [2.5 * 1024 * 1024, "2.5 MB"],
    [3 * 1024 ** 3, "3.0 GB"],
  ])("formats %i bytes as %s", (bytes, expected) => {
    expect(formatSize(bytes)).toBe(expected);
  });
});
