import { packagedDaemon } from "@earendil-works/pi-env";
import type { Logger } from "pino";

import type { SandboxConfig } from "../config.ts";
import type { Paths } from "../paths.ts";
import type { SecretRuntime } from "../secrets/SecretRuntime.ts";
import { BROWSER_SANDBOX_OPTIONS } from "./browserDesktop.ts";
import { createGondolinDriver, detectAccelerator } from "./gondolinDriver.ts";
import { Sandbox } from "./Sandbox.ts";

declare global {
  var sharedSandboxes: Map<string, Sandbox> | undefined;
}

export function createGondolinSandbox(
  deps: { logger: Logger },
  paths: Paths,
  config: SandboxConfig,
  secrets: SecretRuntime,
  appOrigin: string,
): Sandbox {
  return new Sandbox({
    driver: createGondolinDriver(
      paths,
      secrets,
      appOrigin,
      config.allowedInternalHosts,
    ),
    ...BROWSER_SANDBOX_OPTIONS,
    paths,
    config,
    logger: deps.logger,
    accelerator: detectAccelerator,
    daemonFile: packagedDaemon({
      platform: "linux",
      arch: process.arch === "arm64" ? "arm64" : "x64",
    }),
  });
}

export function getSharedSandbox(
  deps: { logger: Logger },
  paths: Paths,
  config: SandboxConfig,
  secrets: SecretRuntime,
  appOrigin: string,
): Sandbox {
  globalThis.sharedSandboxes ??= new Map();
  let sandbox = globalThis.sharedSandboxes.get(paths.root);
  if (sandbox === undefined) {
    sandbox = createGondolinSandbox(deps, paths, config, secrets, appOrigin);
    globalThis.sharedSandboxes.set(paths.root, sandbox);
  }
  return sandbox;
}
