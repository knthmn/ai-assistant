import * as z from "zod";

import type { SandboxVm } from "./driver.ts";
import { APP_BIN_VM_DIR } from "./vmPaths.ts";

export const BROWSER_VIEWER_PORT = 6901;
export const KASMVNC_SOCKET_PATH = "/websockify";
export const KASMVNC_VIEWER_USER = "viewer";
const BROWSER_DESKTOP = `${APP_BIN_VM_DIR}/browser-desktop`;
const NOT_INSTALLED = 3;
const BROWSER_TABS_MAX = 50;
const BROWSER_TAB_TEXT_MAX = 200;
const BROWSER_TABS_OUTPUT_MAX = 64 * 1024;

const tabText = z
  .string()
  .transform((text) => text.slice(0, BROWSER_TAB_TEXT_MAX));
const browserTabsSchema = z.object({
  tabs: z
    .array(
      z.object({
        session: z
          .string()
          .nullable()
          .transform(
            (session) => session?.slice(0, BROWSER_TAB_TEXT_MAX) ?? null,
          ),
        title: tabText,
        url: tabText,
      }),
    )
    .transform((tabs) => tabs.slice(0, BROWSER_TABS_MAX)),
  lastUsedMs: z.number().nullable(),
});
export type BrowserTabs = z.infer<typeof browserTabsSchema>;

type Exec = Pick<SandboxVm, "exec">;

function desktopCommand(...args: string[]): string[] {
  return [
    "/bin/sh",
    "-c",
    `if [ -x ${BROWSER_DESKTOP} ]; then exec ${BROWSER_DESKTOP} "$@"; else exit ${String(NOT_INSTALLED)}; fi`,
    "browser-desktop",
    ...args,
  ];
}

export const BROWSER_VIEWER_CLOSED = desktopCommand("viewer-closed");

export async function stopBrowserDesktop(vm: Exec): Promise<void> {
  const result = await vm.exec(desktopCommand("stop"));
  if (result.exitCode !== 0 && result.exitCode !== NOT_INSTALLED) {
    throw new Error(
      `Could not stop the browser (exit ${String(result.exitCode)}): ${result.stderr.trim()}`,
    );
  }
}

export async function readViewerSecret(vm: Exec): Promise<string | undefined> {
  const result = await vm.exec(desktopCommand("viewer-secret"));
  const secret = result.stdout.trim();
  return result.exitCode === 0 && /^[A-Za-z0-9]{16,}$/.test(secret)
    ? secret
    : undefined;
}

export async function readBrowserTabs(vm: Exec): Promise<BrowserTabs> {
  const result = await vm.exec(desktopCommand("tabs"));
  if (result.exitCode === NOT_INSTALLED) {
    return { tabs: [], lastUsedMs: null };
  }
  if (result.exitCode !== 0) {
    throw new Error(
      `Could not read the browser tabs (exit ${String(result.exitCode)}): ${result.stderr.trim()}`,
    );
  }
  if (Buffer.byteLength(result.stdout) > BROWSER_TABS_OUTPUT_MAX) {
    throw new Error("The browser tab list is too large");
  }
  return browserTabsSchema.parse(JSON.parse(result.stdout));
}

export async function hasOpenTabs(vm: Exec): Promise<boolean> {
  return (await readBrowserTabs(vm)).tabs.length > 0;
}

export const BROWSER_SANDBOX_OPTIONS = {
  ingressPort: BROWSER_VIEWER_PORT,
  beforeStop: stopBrowserDesktop,
  idleBlocker: hasOpenTabs,
};
