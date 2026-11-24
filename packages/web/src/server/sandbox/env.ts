import type { ExecutionEnv } from "@earendil-works/pi-durable/env";
import { Connection, RemoteExecutionEnv } from "@earendil-works/pi-env";

import type { SshEndpoint } from "./driver.ts";
import { SANDBOX_DAEMON_WRAPPER_PATH, type Sandbox } from "./Sandbox.ts";
import { HOME_VM_DIR } from "./vmPaths.ts";

const SANDBOX_ENV_ID = "sandbox";
const START_FAILURES = [
  "pi-env exited with code",
  "pi-env did not answer",
] as const;
const LOST_FAILURES = [...START_FAILURES, "pi-env connection timed out"];

type SandboxControl = Pick<
  Sandbox,
  "ensureRunning" | "hold" | "onStop" | "checkHealth"
>;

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
      const call = async (args: unknown[]) => {
        const env = currentEnv();
        const method = Reflect.get(env, property) as (
          ...a: unknown[]
        ) => unknown;
        return await method.apply(env, args);
      };
      return async (...args: unknown[]) => {
        const release = sandbox.hold();
        try {
          let outcome = await settle(call(args));
          const message = failureMessage(outcome);
          if (
            message !== undefined &&
            LOST_FAILURES.some((prefix) => message.startsWith(prefix)) &&
            (await sandbox.checkHealth()) === "recovered" &&
            START_FAILURES.some((prefix) => message.startsWith(prefix))
          ) {
            outcome = await settle(call(args));
          }
          if (!outcome.ok) {
            throw outcome.error;
          }
          return outcome.value;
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

type Settled = { ok: true; value: unknown } | { ok: false; error: unknown };

async function settle(work: Promise<unknown>): Promise<Settled> {
  try {
    return { ok: true, value: await work };
  } catch (error) {
    return { ok: false, error };
  }
}

function failureMessage(outcome: Settled): string | undefined {
  const error = outcome.ok ? returnedError(outcome.value) : outcome.error;
  return error instanceof Error ? error.message : undefined;
}

function returnedError(value: unknown): unknown {
  if (
    typeof value === "object" &&
    value !== null &&
    "ok" in value &&
    value.ok === false &&
    "error" in value
  ) {
    return value.error;
  }
  return undefined;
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
    SANDBOX_DAEMON_WRAPPER_PATH,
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
