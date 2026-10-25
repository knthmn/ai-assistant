import { existsSync, readFileSync, renameSync, statSync } from "node:fs";

import type { Logger } from "pino";

import type { SandboxConfig } from "../config.ts";
import type { Paths } from "../paths.ts";
import type {
  Accelerator,
  ExecResult,
  IngressEndpoint,
  SandboxBootSource,
  SandboxDriver,
  SandboxVm,
  SshEndpoint,
} from "./driver.ts";
import {
  imageDirectory,
  imageExists,
  readCurrentImage,
  readSpecialModes,
} from "./images.ts";
import { removeOrphanedFiles, stopOrphanedVms } from "./leftovers.ts";
import { APP_BIN_VM_DIR } from "./vmPaths.ts";

export const SANDBOX_DAEMON_PATH = "/usr/local/lib/ai-assistant/pi-env";
const SANDBOX_HOSTNAME = "sandbox";
const GUEST_COMMAND_DIR = "/usr/local/bin";
const CLOSE_TIMEOUT_MS = 30_000;
const BEFORE_STOP_TIMEOUT_MS = 20_000;
const LONGEST_SOCKET_NAME = "gondolin-virtio-ingress-00000000.sock";
const MAX_SOCKET_PATH_BYTES = 107;

export class SandboxUnavailableError extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(`The sandbox is unavailable: ${message}`, options);
    this.name = "SandboxUnavailableError";
  }
}

type SandboxPaths = Pick<
  Paths,
  | "workspace"
  | "skills"
  | "browserProfile"
  | "mounts"
  | "uploads"
  | "docs"
  | "appBin"
  | "sandboxLocal"
  | "sandboxImages"
  | "sandboxCurrentImageFile"
  | "sandboxRootDisk"
  | "sandboxOrphanedRootDisk"
  | "sandboxTemp"
  | "root"
>;

type SandboxDeps = {
  driver: SandboxDriver;
  paths: SandboxPaths;
  config: SandboxConfig;
  logger: Logger;
  accelerator: () => Accelerator;
  daemonFile: string;
  ingressPort?: number;
  beforeStop?: (vm: SandboxVm) => Promise<void>;
  beforeStopTimeoutMs?: number;
  closeTimeoutMs?: number;
  leftovers?: Leftovers;
  platform?: NodeJS.Platform;
};

type Leftovers = {
  stopVms(): number[];
  removeFiles(): string[];
  onExit(listener: () => void): void;
};

function systemLeftovers(paths: SandboxPaths): Leftovers {
  return {
    stopVms: () => stopOrphanedVms(paths.sandboxImages),
    removeFiles: () =>
      removeOrphanedFiles(paths.sandboxLocal, paths.sandboxTemp),
    onExit: (listener) => {
      process.once("exit", listener);
    },
  };
}

type Running = {
  vm: SandboxVm;
  ssh: SshEndpoint;
  ingress: IngressEndpoint | undefined;
  imageDir: string;
};

type RunningSandbox = {
  ingress: IngressEndpoint | undefined;
  imageDir: string;
  exec(command: readonly string[]): Promise<ExecResult>;
};

type State =
  | { kind: "stopped" }
  | { kind: "booting"; promise: Promise<Running> }
  | { kind: "running"; running: Running }
  | { kind: "stopping"; promise: Promise<void> }
  | { kind: "closed" };

export class Sandbox {
  #state: State = { kind: "stopped" };
  #active = 0;
  #viewers = 0;
  #awakeUntilMs: number | undefined;
  #idleTimer: ReturnType<typeof setTimeout> | undefined;
  #cleanedLeftovers = false;
  #closing: Promise<void> | undefined;
  #activityChanged: (() => void) | undefined;
  readonly #stopListeners = new Set<() => void>();

  constructor(private readonly deps: SandboxDeps) {}

  public get state(): State["kind"] {
    return this.#state.kind;
  }

  public async ensureRunning(): Promise<SshEndpoint> {
    for (;;) {
      const state = this.#state;
      switch (state.kind) {
        case "closed":
          throw new SandboxUnavailableError("the app is shutting down");
        case "running":
          return state.running.ssh;
        case "booting":
          if (this.#closing !== undefined) {
            throw new SandboxUnavailableError("the app is shutting down");
          }
          return (await state.promise).ssh;
        case "stopping":
          await state.promise;
          continue;
        case "stopped": {
          if (this.#closing !== undefined) {
            throw new SandboxUnavailableError("the app is shutting down");
          }
          const promise = this.#boot();
          this.#state = { kind: "booting", promise };
          promise.then(
            (running) => {
              if (this.#state.kind === "booting") {
                this.#state = { kind: "running", running };
                this.#scheduleIdleStop();
              }
            },
            () => {
              if (this.#state.kind === "booting") {
                this.#state = { kind: "stopped" };
              }
            },
          );
          return (await promise).ssh;
        }
      }
    }
  }

  public running(): RunningSandbox | undefined {
    if (this.#state.kind !== "running") {
      return undefined;
    }
    const { vm, ingress, imageDir } = this.#state.running;
    return { ingress, imageDir, exec: (command) => vm.exec(command) };
  }

  public onStop(listener: () => void): () => void {
    this.#stopListeners.add(listener);
    return () => this.#stopListeners.delete(listener);
  }

  public hold(): () => void {
    this.#active++;
    this.#cancelIdleStop();
    let released = false;
    return () => {
      if (released) {
        return;
      }
      released = true;
      this.#active--;
      this.#activityChanged?.();
      this.#scheduleIdleStop();
    };
  }

  public holdForViewer(): () => void {
    this.#viewers++;
    this.#cancelIdleStop();
    let released = false;
    return () => {
      if (released) {
        return;
      }
      released = true;
      this.#viewers--;
      this.#scheduleIdleStop();
    };
  }

  public awakeUntil(): Date | undefined {
    return this.#awakeUntilMs === undefined || this.#awakeUntilMs <= Date.now()
      ? undefined
      : new Date(this.#awakeUntilMs);
  }

  public keepAwakeUntil(until: Date | undefined): void {
    this.#awakeUntilMs = until?.getTime();
    this.#scheduleIdleStop();
  }

  public close(): Promise<void> {
    this.#closing ??= this.#close();
    return this.#closing;
  }

  async #close() {
    this.#cancelIdleStop();
    await this.#waitForIdle(this.deps.closeTimeoutMs ?? CLOSE_TIMEOUT_MS);
    for (;;) {
      const state = this.#state;
      if (state.kind === "booting") {
        await state.promise.catch(() => undefined);
      } else if (state.kind === "stopping") {
        await state.promise;
      } else if (state.kind === "running") {
        await this.#stop();
      } else {
        break;
      }
    }
    this.#state = { kind: "closed" };
  }

  async #waitForIdle(timeoutMs: number) {
    if (this.#active === 0) {
      return;
    }
    await new Promise<void>((resolve) => {
      const timer = setTimeout(() => {
        this.deps.logger.warn(
          { active: this.#active },
          "Saving the sandbox with operations still running",
        );
        finish();
      }, timeoutMs);
      const finish = () => {
        clearTimeout(timer);
        this.#activityChanged = undefined;
        resolve();
      };
      this.#activityChanged = () => {
        if (this.#active === 0) {
          finish();
        }
      };
    });
  }

  #busy(): boolean {
    return this.#active > 0 || this.#viewers > 0;
  }

  #scheduleIdleStop() {
    this.#cancelIdleStop();
    if (this.#busy() || this.#state.kind !== "running" || this.#closing) {
      return;
    }
    const delayMs = Math.max(
      this.deps.config.idleStopSeconds * 1000,
      (this.#awakeUntilMs ?? 0) - Date.now(),
    );
    this.#idleTimer = setTimeout(() => {
      this.#idleTimer = undefined;
      this.#idleExpired();
    }, delayMs);
  }

  #idleExpired() {
    if (this.#busy() || this.#state.kind !== "running") {
      return;
    }
    void this.#stop();
  }

  #cancelIdleStop() {
    if (this.#idleTimer !== undefined) {
      clearTimeout(this.#idleTimer);
      this.#idleTimer = undefined;
    }
  }

  #stop(): Promise<void> {
    const state = this.#state;
    if (state.kind !== "running") {
      return Promise.resolve();
    }
    const { vm } = state.running;
    this.#awakeUntilMs = undefined;
    for (const listener of this.#stopListeners) {
      try {
        listener();
      } catch (error) {
        this.deps.logger.warn({ err: error }, "A sandbox stop listener failed");
      }
    }
    const started = Date.now();
    const promise = this.#beforeStop(vm)
      .then(() => vm.checkpoint(this.deps.paths.sandboxRootDisk))
      .then(
        () => {
          this.deps.logger.info(
            {
              durationMs: Date.now() - started,
              bytes: statSync(this.deps.paths.sandboxRootDisk).size,
            },
            "Saved and stopped the sandbox",
          );
        },
        async (error: unknown) => {
          this.deps.logger.error(
            { err: error },
            "Could not save the sandbox; changes since the last save are lost",
          );
          await vm.close().catch(() => undefined);
        },
      );
    const stopping = promise.finally(() => {
      if (this.#state.kind === "stopping" && this.#state.promise === stopping) {
        this.#state = { kind: "stopped" };
      }
    });
    this.#state = { kind: "stopping", promise: stopping };
    return stopping;
  }

  async #beforeStop(vm: SandboxVm): Promise<void> {
    const hook = this.deps.beforeStop;
    if (hook === undefined) {
      return;
    }
    try {
      await withTimeout(
        hook(vm),
        this.deps.beforeStopTimeoutMs ?? BEFORE_STOP_TIMEOUT_MS,
        "The stop preparation timed out",
      );
    } catch (error) {
      this.deps.logger.warn(
        { err: error },
        "Could not prepare the sandbox for stopping",
      );
    }
  }

  async #boot(): Promise<Running> {
    try {
      return await this.#start();
    } catch (error) {
      if (error instanceof SandboxUnavailableError) {
        throw error;
      }
      this.deps.logger.error({ err: error }, "Could not start the sandbox");
      throw new SandboxUnavailableError(
        "it failed to start. The server log has the details.",
        { cause: error },
      );
    }
  }

  async #start(): Promise<Running> {
    const { config, logger, paths } = this.deps;
    const accelerator = this.deps.accelerator();
    if (!accelerator.available && !config.allowSoftwareEmulation) {
      throw new SandboxUnavailableError(
        `${accelerator.reason}. Set sandbox.allowSoftwareEmulation in config.json to run it slowly without hardware acceleration.`,
      );
    }
    this.#checkSocketPaths();
    this.#cleanLeftoversOnce();
    const source = await this.#bootSource();
    const started = Date.now();
    const vm = await this.deps.driver.boot(source, {
      memory: config.memory,
      cpus: config.cpus,
      diskSize: config.diskSize,
      accel: accelerator.available ? accelerator.accel : undefined,
      workspaceDir: paths.workspace,
      mountsDir: paths.mounts,
      skillsDir: paths.skills,
      browserDir: paths.browserProfile,
      uploadsDir: paths.uploads,
      docsDir: paths.docs,
      appBinDir: paths.appBin,
    });
    try {
      await this.#prepare(vm, source);
      const ssh = await vm.enableSsh();
      const ingress =
        this.deps.ingressPort === undefined
          ? undefined
          : await vm.enableIngress(this.deps.ingressPort);
      // bearer:disable javascript_lang_logger_leak
      logger.info(
        { source: source.kind, durationMs: Date.now() - started },
        "Started the sandbox",
      );
      return { vm, ssh, ingress, imageDir: source.imageDir };
    } catch (error) {
      await vm.close().catch(() => undefined);
      throw error;
    }
  }

  #checkSocketPaths() {
    if ((this.deps.platform ?? process.platform) === "darwin") {
      return;
    }
    const longest = `${this.deps.paths.sandboxTemp}/${LONGEST_SOCKET_NAME}`;
    const bytes = Buffer.byteLength(longest);
    if (bytes > MAX_SOCKET_PATH_BYTES) {
      const limit =
        MAX_SOCKET_PATH_BYTES -
        (bytes - Buffer.byteLength(this.deps.paths.root));
      throw new SandboxUnavailableError(
        `the data directory path is too long for the VM sockets. Use a DATA_DIR of at most ${String(limit)} bytes.`,
      );
    }
  }

  async #bootSource(): Promise<SandboxBootSource> {
    const { driver, logger, paths } = this.deps;
    if (existsSync(paths.sandboxRootDisk)) {
      let buildId: string | undefined;
      try {
        buildId = await driver.checkpointImage(paths.sandboxRootDisk);
      } catch (error) {
        // bearer:disable javascript_lang_logger_leak
        logger.warn({ err: error }, "Could not read the saved sandbox");
      }
      if (buildId !== undefined && imageExists(paths, buildId)) {
        return {
          kind: "checkpoint",
          path: paths.sandboxRootDisk,
          imageDir: imageDirectory(paths, buildId),
        };
      }
      const orphaned = paths.sandboxOrphanedRootDisk;
      renameSync(paths.sandboxRootDisk, orphaned);
      // bearer:disable javascript_lang_logger_leak
      logger.warn(
        { buildId, movedTo: orphaned },
        "The image of the saved sandbox is missing; starting a fresh sandbox",
      );
    }
    const current = readCurrentImage(paths);
    if (current === undefined || !imageExists(paths, current)) {
      throw new SandboxUnavailableError(
        "no sandbox image is built. Run `vp run sandbox:build` in packages/web.",
      );
    }
    return { kind: "image", imageDir: imageDirectory(paths, current) };
  }

  async #prepare(vm: SandboxVm, source: SandboxBootSource) {
    const modes =
      source.kind === "image" ? readSpecialModes(source.imageDir) : [];
    const script = [
      "set -eu",
      ...modes.map(
        ({ mode, path }) => `if [ -e ${path} ]; then chmod ${mode} ${path}; fi`,
      ),
      `hostname ${SANDBOX_HOSTNAME}`,
      `echo ${SANDBOX_HOSTNAME} > /etc/hostname`,
      `grep -q ' ${SANDBOX_HOSTNAME}$' /etc/hosts || echo '127.0.1.1 ${SANDBOX_HOSTNAME}' >> /etc/hosts`,
      `mkdir -p ${SANDBOX_DAEMON_PATH.slice(0, SANDBOX_DAEMON_PATH.lastIndexOf("/"))}`,
      `find ${GUEST_COMMAND_DIR} -maxdepth 1 -type l -lname '${APP_BIN_VM_DIR}/*' -delete`,
      `for file in ${APP_BIN_VM_DIR}/*; do if [ -f "$file" ] && [ -x "$file" ]; then target=${GUEST_COMMAND_DIR}/\${file##*/}; rm -rf "$target"; ln -s "$file" "$target"; fi; done`,
    ].join("\n");
    await checkedExec(vm, ["/bin/sh", "-c", script]);
    await vm.writeFile(SANDBOX_DAEMON_PATH, readFileSync(this.deps.daemonFile));
    await checkedExec(vm, ["chmod", "755", SANDBOX_DAEMON_PATH]);
  }

  #cleanLeftoversOnce() {
    if (this.#cleanedLeftovers) {
      return;
    }
    this.#cleanedLeftovers = true;
    const leftovers = this.deps.leftovers ?? systemLeftovers(this.deps.paths);
    leftovers.onExit(() => {
      try {
        leftovers.stopVms();
      } catch {
        return;
      }
    });
    try {
      const stopped = leftovers.stopVms();
      if (stopped.length > 0) {
        this.deps.logger.warn(
          { pids: stopped },
          "Stopped sandbox VMs left by an earlier crash",
        );
      }
      const removed = leftovers.removeFiles();
      if (removed.length > 0) {
        this.deps.logger.warn(
          { removed },
          "Removed sandbox files left by an earlier run",
        );
      }
    } catch (error) {
      this.deps.logger.warn(
        { err: error },
        "Could not clean up after an earlier crash",
      );
    }
  }
}

async function checkedExec(vm: SandboxVm, command: readonly string[]) {
  const result = await vm.exec(command);
  if (result.exitCode !== 0) {
    throw new Error(
      `Sandbox setup failed (exit ${String(result.exitCode)}): ${result.stderr.trim()}`,
    );
  }
}

async function withTimeout<T>(
  work: Promise<T>,
  timeoutMs: number,
  message: string,
): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      work,
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => {
          reject(new Error(message));
        }, timeoutMs);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}
