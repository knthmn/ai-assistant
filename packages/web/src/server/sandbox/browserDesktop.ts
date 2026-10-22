import type { SandboxVm } from "./driver.ts";

export const BROWSER_VIEWER_PORT = 6901;
export const KASMVNC_SOCKET_PATH = "/websockify";
export const KASMVNC_VIEWER_USER = "viewer";
const BROWSER_DESKTOP = "/usr/local/bin/browser-desktop";
const NOT_INSTALLED = 3;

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

export async function browserAwakeSeconds(
  vm: Exec,
  limitSeconds: number,
): Promise<number> {
  if (limitSeconds <= 0) {
    return 0;
  }
  const result = await vm.exec(
    desktopCommand("awake-seconds", String(limitSeconds)),
  );
  const seconds = Number(result.stdout.trim());
  return result.exitCode === 0 && Number.isInteger(seconds)
    ? Math.min(Math.max(seconds, 0), limitSeconds)
    : 0;
}

export async function readViewerSecret(vm: Exec): Promise<string | undefined> {
  const result = await vm.exec(desktopCommand("viewer-secret"));
  const secret = result.stdout.trim();
  return result.exitCode === 0 && /^[A-Za-z0-9]{16,}$/.test(secret)
    ? secret
    : undefined;
}

export function browserSandboxOptions(config: {
  browserIdleStopSeconds: number;
}) {
  return {
    ingressPort: BROWSER_VIEWER_PORT,
    beforeStop: stopBrowserDesktop,
    stayAwake: (vm: Exec) =>
      browserAwakeSeconds(vm, config.browserIdleStopSeconds),
    stayAwakeLimitSeconds: config.browserIdleStopSeconds,
  };
}
