import { describe, expect, it } from "vite-plus/test";

import { isAppPath } from "./appPath";

describe("isAppPath", () => {
  it.each(["/", "/settings/general", "/?message=abc#end"])(
    "accepts %s",
    (value) => {
      expect(isAppPath(value)).toBe(true);
    },
  );

  it.each([
    "",
    "settings",
    "https://example.com/",
    "//example.com",
    "/\\example.com",
    "/\t/example.com",
    "\\\\example.com",
  ])("rejects %j", (value) => {
    expect(isAppPath(value)).toBe(false);
  });
});
