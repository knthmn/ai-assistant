import { describe, expect, it } from "vite-plus/test";

import { parseSpecialModes } from "@/server/sandbox/images";

describe("parseSpecialModes", () => {
  it("parses the mode and path of each line", () => {
    expect(
      parseSpecialModes("4755 /usr/bin/su\n\n2755 /usr/bin/chage\n"),
    ).toEqual([
      { mode: "4755", path: "/usr/bin/su" },
      { mode: "2755", path: "/usr/bin/chage" },
    ]);
  });

  it("rejects lines that could inject shell commands", () => {
    expect(() => parseSpecialModes("4755 /usr/bin/su;reboot")).toThrow(
      "Invalid special mode line",
    );
    expect(() => parseSpecialModes("4755 relative/path")).toThrow(
      "Invalid special mode line",
    );
  });
});
