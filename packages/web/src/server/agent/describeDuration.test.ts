import { describe, expect, it } from "vite-plus/test";

import { describeDuration } from "@/server/agent/describeDuration";

describe("describeDuration", () => {
  it.each([
    [45, "45 seconds"],
    [60, "a minute"],
    [600, "10 minutes"],
    [5400, "90 minutes"],
    [3600, "an hour"],
    [21_600, "6 hours"],
  ])("describes %i seconds as %s", (seconds, text) => {
    expect(describeDuration(seconds)).toBe(text);
  });
});
