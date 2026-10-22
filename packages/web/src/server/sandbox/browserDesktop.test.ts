import { describe, expect, it, vi } from "vite-plus/test";

import {
  BROWSER_VIEWER_PORT,
  browserAwakeSeconds,
  browserSandboxOptions,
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
  it("clamps the stay-awake answer from the guest to the limit", async () => {
    expect(await browserAwakeSeconds(vm(0, "9999\n"), 600)).toBe(600);
    expect(await browserAwakeSeconds(vm(0, "120\n"), 600)).toBe(120);
    expect(await browserAwakeSeconds(vm(0, "-5\n"), 600)).toBe(0);
    expect(await browserAwakeSeconds(vm(0, "abc\n"), 600)).toBe(0);
    expect(await browserAwakeSeconds(vm(3, "500\n"), 600)).toBe(0);

    const idle = vm(0, "500\n");
    expect(await browserAwakeSeconds(idle, 0)).toBe(0);
    expect(idle.exec).not.toHaveBeenCalled();
  });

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

  it("wires the browser idle time into the sandbox options", async () => {
    const options = browserSandboxOptions({ browserIdleStopSeconds: 450 });
    const guest = vm(0, "9999\n");

    expect(options.ingressPort).toBe(BROWSER_VIEWER_PORT);
    expect(options.beforeStop).toBe(stopBrowserDesktop);
    expect(options.stayAwakeLimitSeconds).toBe(450);
    expect(await options.stayAwake(guest)).toBe(450);
    expect(guest.exec.mock.calls[0]?.[0]).toContain("450");
  });
});
