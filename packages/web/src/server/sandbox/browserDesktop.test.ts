import { describe, expect, it, vi } from "vite-plus/test";

import {
  BROWSER_SANDBOX_OPTIONS,
  BROWSER_VIEWER_PORT,
  readViewerSecret,
  stopBrowserDesktop,
} from "./browserDesktop.ts";

function vm(exitCode: number, stdout = "", stderr = "") {
  return {
    exec: vi.fn((_command: readonly string[]) =>
      Promise.resolve({ exitCode, stdout, stderr }),
    ),
  };
}

describe("browserDesktop", () => {
  it("accepts only a long alphanumeric viewer password", async () => {
    expect(await readViewerSecret(vm(0, "abcDEF0123456789xyz\n"))).toBe(
      "abcDEF0123456789xyz",
    );
    expect(await readViewerSecret(vm(0, "short\n"))).toBeUndefined();
    expect(
      await readViewerSecret(vm(0, "abcDEF0123456789$(reboot)\n")),
    ).toBeUndefined();
    expect(await readViewerSecret(vm(3))).toBeUndefined();
  });

  it("stops the browser and ignores images without it", async () => {
    await expect(stopBrowserDesktop(vm(0))).resolves.toBeUndefined();
    await expect(stopBrowserDesktop(vm(3))).resolves.toBeUndefined();
    await expect(stopBrowserDesktop(vm(1, "", "stuck"))).rejects.toThrow(
      "stuck",
    );
  });

  it("stops the browser before the sandbox saves its disk", () => {
    expect(BROWSER_SANDBOX_OPTIONS).toEqual({
      ingressPort: BROWSER_VIEWER_PORT,
      beforeStop: stopBrowserDesktop,
    });
  });
});
