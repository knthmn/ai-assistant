import type { ExecutionEnv } from "@earendil-works/pi-durable/env";
import { Connection, RemoteExecutionEnv } from "@earendil-works/pi-env";

import type { SshEndpoint } from "./driver.ts";
import { SANDBOX_DAEMON_PATH, type Sandbox } from "./Sandbox.ts";
import { HOME_VM_DIR } from "./vmPaths.ts";

const SANDBOX_ENV_ID = "sandbox";

type SandboxControl = Pick<Sandbox, "ensureRunning" | "hold" | "onStop">;

type SandboxEnvOptions = {
  daemonCommand?: (ssh: SshEndpoint) => readonly string[];
};

export function createSandboxEnv(
  sandbox: SandboxControl,
  options: SandboxEnvOptions = {},
): ExecutionEnv {
  let cwd = HOME_VM_DIR;
  let current: { connection: Connection; env: RemoteExecutionEnv } | undefined;

  const currentEnv = () => {
    current ??= openEnv(sandbox, options);
    current.env.cwd = cwd;
    return current.env;
  };

  sandbox.onStop(() => {
    const closing = current;
    current = undefined;
    closing?.connection.close();
  });

  return new Proxy({} as ExecutionEnv, {
    get(_target, property) {
      if (property === "id") {
        return SANDBOX_ENV_ID;
      }
      if (property === "cwd") {
        return cwd;
      }
      const value: unknown = Reflect.get(currentEnv(), property);
      if (typeof value !== "function") {
        return value;
      }
      return async (...args: unknown[]) => {
        const release = sandbox.hold();
        try {
          const env = currentEnv();
          const method = Reflect.get(env, property) as (
            ...a: unknown[]
          ) => unknown;
          return await method.apply(env, args);
        } finally {
          release();
        }
      };
    },
    set(_target, property, value) {
      if (property !== "cwd" || typeof value !== "string") {
        return false;
      }
      cwd = value;
      return true;
    },
    has(_target, property) {
      return property in currentEnv();
    },
  });
}

function sshDaemonCommand(ssh: SshEndpoint): readonly string[] {
  return [
    "ssh",
    "-T",
    "-F",
    "/dev/null",
    "-i",
    ssh.identityFile,
    "-p",
    String(ssh.port),
    "-o",
    "BatchMode=yes",
    "-o",
    "IdentitiesOnly=yes",
    "-o",
    "StrictHostKeyChecking=no",
    "-o",
    "UserKnownHostsFile=/dev/null",
    "-o",
    "LogLevel=ERROR",
    `${ssh.user}@${ssh.host}`,
    "--",
    SANDBOX_DAEMON_PATH,
  ];
}

function openEnv(sandbox: SandboxControl, options: SandboxEnvOptions) {
  const daemonCommand = options.daemonCommand ?? sshDaemonCommand;
  const connection = new Connection({
    command: async () => daemonCommand(await sandbox.ensureRunning()),
  });
  const env = new RemoteExecutionEnv({
    connection,
    id: SANDBOX_ENV_ID,
    cwd: HOME_VM_DIR,
  });
  return { connection, env };
}
