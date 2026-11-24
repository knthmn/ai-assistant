import { describe, expect, it, vi } from "vite-plus/test";

import {
  BROWSER_SANDBOX_OPTIONS,
  BROWSER_VIEWER_PORT,
  hasOpenTabs,
  readBrowserTabs,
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

  it("stops the browser before the sandbox saves its disk and keeps it up for open tabs", () => {
    expect(BROWSER_SANDBOX_OPTIONS).toEqual({
      ingressPort: BROWSER_VIEWER_PORT,
      beforeStop: stopBrowserDesktop,
      idleBlocker: hasOpenTabs,
    });
  });

  it("reads the open tabs and cuts long values", async () => {
    const tabs = Array.from({ length: 60 }, (_, index) => ({
      session: index === 0 ? "research" : null,
      title: "t".repeat(300),
      url: `https://example.com/${String(index)}`,
    }));
    const read = vm(0, JSON.stringify({ tabs, lastUsedMs: 1234 }));

    const result = await readBrowserTabs(read);

    expect(read.exec.mock.calls[0]?.[0]).toContain("tabs");
    expect(result.lastUsedMs).toBe(1234);
    expect(result.tabs).toHaveLength(50);
    expect(result.tabs[0]).toEqual({
      session: "research",
      title: "t".repeat(200),
      url: "https://example.com/0",
    });
    expect(await hasOpenTabs(read)).toBe(true);
    expect(await hasOpenTabs(vm(0, '{"tabs":[],"lastUsedMs":null}\n'))).toBe(
      false,
    );
  });

  it("reports no tabs on images without the browser, and rejects bad output", async () => {
    expect(await readBrowserTabs(vm(3))).toEqual({
      tabs: [],
      lastUsedMs: null,
    });
    await expect(readBrowserTabs(vm(0, "not json"))).rejects.toThrow();
    await expect(
      readBrowserTabs(vm(0, '{"tabs":[{"title":1}],"lastUsedMs":null}')),
    ).rejects.toThrow();
    await expect(readBrowserTabs(vm(1, "", "broken"))).rejects.toThrow(
      "broken",
    );
    await expect(
      readBrowserTabs(
        vm(0, `{"tabs":[],"lastUsedMs":null}${" ".repeat(70_000)}`),
      ),
    ).rejects.toThrow("too large");
  });
});
