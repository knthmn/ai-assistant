import { describe, expect, it } from "vite-plus/test";

import { formatFileSize } from "@/lib/formatFileSize";

describe("formatFileSize", () => {
  it.each([
    [0, "0 bytes"],
    [1, "1 byte"],
    [1023, "1,023 bytes"],
    [1536, "1.5 kB"],
    [100 * 1024 * 1024, "100 MB"],
    [2 * 1024 ** 3, "2 GB"],
  ])("formats %i bytes", (bytes, expected) => {
    expect(formatFileSize(bytes, "en")).toBe(expected);
  });
});
