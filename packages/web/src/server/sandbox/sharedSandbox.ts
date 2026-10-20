import { packagedDaemon } from "@earendil-works/pi-env";
import type { Logger } from "pino";

import type { SandboxConfig } from "../config.ts";
import type { Paths } from "../paths.ts";
import { createGondolinDriver, detectAccelerator } from "./gondolinDriver.ts";
import { Sandbox } from "./Sandbox.ts";

declare global {
  var sharedSandboxes: Map<string, Sandbox> | undefined;
}

export function createGondolinSandbox(
  deps: { logger: Logger },
  paths: Paths,
  config: SandboxConfig,
): Sandbox {
  return new Sandbox({
    driver: createGondolinDriver(paths),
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
): Sandbox {
  globalThis.sharedSandboxes ??= new Map();
  let sandbox = globalThis.sharedSandboxes.get(paths.root);
  if (sandbox === undefined) {
    sandbox = createGondolinSandbox(deps, paths, config);
    globalThis.sharedSandboxes.set(paths.root, sandbox);
  }
  return sandbox;
}
