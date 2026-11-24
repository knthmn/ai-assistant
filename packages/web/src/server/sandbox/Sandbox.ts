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
export const SANDBOX_DAEMON_WRAPPER_PATH =
  "/usr/local/lib/ai-assistant/pi-env-serve";
const DAEMON_WRAPPER = [
  "#!/bin/sh",
  "echo 0 > /proc/self/oom_score_adj",
  `exec ${SANDBOX_DAEMON_PATH} "$@"`,
  "",
].join("\n");
const PROTECTED_PROCESSES = [
  "sandboxd",
  "sandboxssh",
  "sandboxfs",
  "sandboxingress",
];
const EARLYOOM_AVOID = [
  ...PROTECTED_PROCESSES,
  "sshd",
  "sshd-session",
  "pi-env",
];
export const MEMORY_SETUP_SCRIPT = [
  "status=0",
  "load_module() {",
  "  dir=/lib/modules/$(uname -r)",
  '  for file in $(awk -F\': *\' -v name="$1" \'$1 ~ "/" name "[.]ko" { print $1; n = split($2, deps, " "); for (i = 1; i <= n; i++) print deps[i] }\' "$dir/modules.dep" | tac); do',
  '    module=$(basename "$file" | sed "s/[.]ko.*//; s/-/_/g")',
  '    [ -d "/sys/module/$module" ] && continue',
  '    case "$file" in',
  '      *.gz) gzip -dc "$dir/$file" > /run/module.ko && insmod /run/module.ko || return 1 ;;',
  '      *) insmod "$dir/$file" || return 1 ;;',
  "    esac",
  "  done",
  "  rm -f /run/module.ko",
  "}",
  "if ! grep -q '^/dev/zram0 ' /proc/swaps; then",
  "  if command -v insmod >/dev/null; then",
  "    kb=$(awk '/^MemTotal:/ { print $2 }' /proc/meminfo)",
  "    { [ -e /sys/block/zram0 ] || load_module zram; } && { echo zstd > /sys/block/zram0/comp_algorithm && echo $((kb * 512)) > /sys/block/zram0/disksize && mkswap /dev/zram0 >/dev/null && swapon -p 100 /dev/zram0; } || status=1",
  "  else",
  "    echo 'insmod is missing; skipping the zram swap' >&2",
  "  fi",
  "fi",
  "sysctl -q -w vm.swappiness=100 || status=1",
  `for name in ${PROTECTED_PROCESSES.join(" ")}; do`,
  '  for pid in $(pgrep -x "$name"); do echo -1000 > "/proc/$pid/oom_score_adj" || status=1; done',
  "done",
  'if [ -s /run/sshd.pid ]; then echo -1000 > "/proc/$(cat /run/sshd.pid)/oom_score_adj" || status=1; fi',
  "if ! pgrep -x earlyoom >/dev/null; then",
  "  if command -v earlyoom >/dev/null; then",
  `    setsid earlyoom -m 5 -s 10 --prefer '^(chromium|chrome)' --avoid '^(${EARLYOOM_AVOID.join("|")})$' >/var/log/earlyoom.log 2>&1 </dev/null &`,
  "  else",
  "    echo 'earlyoom is missing; skipping the low-memory killer' >&2",
  "  fi",
  "fi",
  'exit "$status"',
].join("\n");
const SANDBOX_HOSTNAME = "sandbox";
const GUEST_COMMAND_DIR = "/usr/local/bin";
const CLOSE_TIMEOUT_MS = 30_000;
const BEFORE_STOP_TIMEOUT_MS = 20_000;
export const HEALTH_TIMEOUT_MS = 10_000;
export const HEALTH_INTERVAL_MS = 5 * 60_000;
const CHECKPOINT_TIMEOUT_MS = 120_000;
const RECOVERED_CLOSE_TIMEOUT_MS = 10_000;
const IDLE_CHECK_FAILURES_MAX = 3;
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
  | "sandboxCrashedRootDisk"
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
  idleBlocker?: (vm: SandboxVm) => Promise<boolean>;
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
  | { kind: "stopping"; promise: Promise<void>; recovery: boolean }
  | { kind: "closed" };

type SandboxHealth = "ok" | "recovered" | "stopped";

class IdleCheckTimeoutError extends Error {
  constructor() {
    super("The open-tab check timed out");
    this.name = "IdleCheckTimeoutError";
  }
}

class SaveTimeoutError extends Error {
  constructor() {
    super("The save timed out");
    this.name = "SaveTimeoutError";
  }
}

export class Sandbox {
  #state: State = { kind: "stopped" };
  #active = 0;
  #viewers = 0;
  #awakeUntilMs: number | undefined;
  #idleTimer: ReturnType<typeof setTimeout> | undefined;
  #cleanedLeftovers = false;
  #closing: Promise<void> | undefined;
  #activityChanged: (() => void) | undefined;
  #healthTimer: ReturnType<typeof setInterval> | undefined;
  #healthCheck: Promise<SandboxHealth> | undefined;
  #idleCheckFailures = 0;
  readonly #stopListeners = new Set<() => void>();
  readonly #recoveredListeners = new Set<(reason: string) => void>();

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
                this.#startHealthChecks();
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

  public onRecovered(listener: (reason: string) => void): () => void {
    this.#recoveredListeners.add(listener);
    return () => this.#recoveredListeners.delete(listener);
  }

  public checkHealth(): Promise<SandboxHealth> {
    this.#healthCheck ??= this.#checkHealth().finally(() => {
      this.#healthCheck = undefined;
    });
    return this.#healthCheck;
  }

  async #checkHealth(): Promise<SandboxHealth> {
    const state = this.#state;
    if (state.kind === "stopping" && state.recovery) {
      await state.promise;
      return "recovered";
    }
    if (state.kind !== "running") {
      return "stopped";
    }
    const { vm } = state.running;
    const reason = await probe(vm);
    if (reason === undefined) {
      return "ok";
    }
    const current = this.#state;
    if (current.kind !== "running" || current.running.vm !== vm) {
      return this.#checkHealth();
    }
    await this.#recover(reason);
    return "recovered";
  }

  #startHealthChecks() {
    this.#stopHealthChecks();
    this.#healthTimer = setInterval(() => {
      void this.checkHealth();
    }, HEALTH_INTERVAL_MS);
    this.#healthTimer.unref();
  }

  #stopHealthChecks() {
    if (this.#healthTimer !== undefined) {
      clearInterval(this.#healthTimer);
      this.#healthTimer = undefined;
    }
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

  public viewerOpen(): boolean {
    return this.#viewers > 0;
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
    this.#stopHealthChecks();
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
    const state = this.#state;
    if (this.#busy() || state.kind !== "running") {
      return;
    }
    const blocker = this.deps.idleBlocker;
    if (blocker === undefined) {
      void this.#stop();
      return;
    }
    const { vm } = state.running;
    void this.#checkIdleBlocker(blocker, vm);
  }

  async #checkIdleBlocker(
    blocker: (vm: SandboxVm) => Promise<boolean>,
    vm: SandboxVm,
  ) {
    let outcome: "blocked" | "free" | "timeout";
    try {
      outcome = (await withTimeout(
        blocker(vm),
        HEALTH_TIMEOUT_MS,
        () => new IdleCheckTimeoutError(),
      ))
        ? "blocked"
        : "free";
      this.#idleCheckFailures = 0;
    } catch (error) {
      if (error instanceof IdleCheckTimeoutError) {
        outcome = "timeout";
      } else {
        this.#idleCheckFailures++;
        const giveUp = this.#idleCheckFailures >= IDLE_CHECK_FAILURES_MAX;
        this.deps.logger.warn(
          { err: error, failures: this.#idleCheckFailures },
          giveUp
            ? "Could not check whether the sandbox may stop; stopping it after repeated failures"
            : "Could not check whether the sandbox may stop; checking again later",
        );
        outcome = giveUp ? "free" : "blocked";
      }
    }
    if (!this.#mayStopIdle(vm)) {
      return;
    }
    if (outcome === "timeout") {
      if ((await this.checkHealth()) === "ok" && this.#mayStopIdle(vm)) {
        void this.#stop();
      }
    } else if (outcome === "blocked") {
      this.#scheduleIdleStop();
    } else {
      void this.#stop();
    }
  }

  #cancelIdleStop() {
    if (this.#idleTimer !== undefined) {
      clearTimeout(this.#idleTimer);
      this.#idleTimer = undefined;
    }
  }

  #mayStopIdle(vm: SandboxVm): boolean {
    const state = this.#state;
    return (
      state.kind === "running" &&
      state.running.vm === vm &&
      !this.#busy() &&
      this.#idleTimer === undefined &&
      this.#closing === undefined
    );
  }

  #stop(): Promise<void> {
    const state = this.#state;
    if (state.kind !== "running") {
      return Promise.resolve();
    }
    const { vm } = state.running;
    this.#leaveRunning();
    const started = Date.now();
    return this.#setStopping(this.#save(vm, started), false);
  }

  async #save(vm: SandboxVm, started: number): Promise<void> {
    const { logger, paths } = this.deps;
    if (!(await this.#beforeStop(vm))) {
      const reason = await probe(vm);
      if (reason !== undefined) {
        await this.#salvage(
          vm,
          `the browser stop timed out and ${reason}`,
          started,
        );
        return;
      }
    }
    try {
      await withTimeout(
        vm.checkpoint(paths.sandboxRootDisk),
        CHECKPOINT_TIMEOUT_MS,
        () => new SaveTimeoutError(),
      );
      // bearer:disable javascript_lang_logger_leak
      logger.info(
        {
          durationMs: Date.now() - started,
          bytes: statSync(paths.sandboxRootDisk).size,
        },
        "Saved and stopped the sandbox",
      );
    } catch (error) {
      if (error instanceof SaveTimeoutError) {
        await this.#salvage(vm, "the save timed out", started);
        return;
      }
      // bearer:disable javascript_lang_logger_leak
      logger.error(
        { err: error },
        "Could not save the sandbox; changes since the last save are lost",
      );
      await vm.close().catch(() => undefined);
    }
  }

  #recover(reason: string): Promise<void> {
    const state = this.#state;
    if (state.kind !== "running") {
      return Promise.resolve();
    }
    const { vm } = state.running;
    this.#leaveRunning();
    return this.#setStopping(this.#salvage(vm, reason, Date.now()), true);
  }

  async #salvage(vm: SandboxVm, reason: string, started: number) {
    const { logger, paths } = this.deps;
    try {
      vm.kill();
    } catch (error) {
      // bearer:disable javascript_lang_logger_leak
      logger.warn({ err: error }, "Could not kill the sandbox VM");
    }
    try {
      await withTimeout(
        vm.salvage(paths.sandboxRootDisk),
        CHECKPOINT_TIMEOUT_MS,
        () => new SaveTimeoutError(),
      );
      // bearer:disable javascript_lang_logger_leak
      logger.error(
        { reason, durationMs: Date.now() - started },
        "The sandbox stopped answering; it was killed and its disk saved",
      );
    } catch (error) {
      let movedTo: string | undefined;
      try {
        if (vm.moveDisk(paths.sandboxCrashedRootDisk)) {
          movedTo = paths.sandboxCrashedRootDisk;
        }
      } catch (moveError) {
        // bearer:disable javascript_lang_logger_leak
        logger.warn(
          { err: moveError },
          "Could not move the sandbox disk aside",
        );
      }
      // bearer:disable javascript_lang_logger_leak
      logger.error(
        { err: error, reason, movedTo, durationMs: Date.now() - started },
        "The sandbox stopped answering and was killed, but its disk could not be saved; the next start uses the last save",
      );
      await withTimeout(
        vm.close(),
        RECOVERED_CLOSE_TIMEOUT_MS,
        () => new Error("Closing the VM timed out"),
      ).catch(() => undefined);
    }
    for (const listener of this.#recoveredListeners) {
      try {
        listener(reason);
      } catch (error) {
        // bearer:disable javascript_lang_logger_leak
        logger.warn({ err: error }, "A sandbox recovery listener failed");
      }
    }
  }

  #leaveRunning() {
    this.#awakeUntilMs = undefined;
    this.#idleCheckFailures = 0;
    this.#cancelIdleStop();
    this.#stopHealthChecks();
    for (const listener of this.#stopListeners) {
      try {
        listener();
      } catch (error) {
        this.deps.logger.warn({ err: error }, "A sandbox stop listener failed");
      }
    }
  }

  #setStopping(work: Promise<void>, recovery: boolean): Promise<void> {
    const stopping = work.finally(() => {
      if (this.#state.kind === "stopping" && this.#state.promise === stopping) {
        this.#state = { kind: "stopped" };
      }
    });
    this.#state = { kind: "stopping", promise: stopping, recovery };
    return stopping;
  }

  async #beforeStop(vm: SandboxVm): Promise<boolean> {
    const hook = this.deps.beforeStop;
    if (hook === undefined) {
      return true;
    }
    let timedOut = false;
    try {
      await withTimeout(
        hook(vm),
        this.deps.beforeStopTimeoutMs ?? BEFORE_STOP_TIMEOUT_MS,
        () => {
          timedOut = true;
          return new Error("The stop preparation timed out");
        },
      );
    } catch (error) {
      this.deps.logger.warn(
        { err: error },
        "Could not prepare the sandbox for stopping",
      );
    }
    return !timedOut;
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
      await this.#setUpMemory(vm);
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
    await vm.writeFile(
      SANDBOX_DAEMON_WRAPPER_PATH,
      new TextEncoder().encode(DAEMON_WRAPPER),
    );
    await checkedExec(vm, [
      "chmod",
      "755",
      SANDBOX_DAEMON_PATH,
      SANDBOX_DAEMON_WRAPPER_PATH,
    ]);
  }

  async #setUpMemory(vm: SandboxVm) {
    const { logger } = this.deps;
    try {
      const result = await vm.exec(["/bin/sh", "-c", MEMORY_SETUP_SCRIPT]);
      const stderr = result.stderr.trim();
      if (result.exitCode !== 0) {
        // bearer:disable javascript_lang_logger_leak
        logger.warn(
          { exitCode: result.exitCode, stderr },
          "Could not set up the sandbox swap and low-memory killer",
        );
      } else if (stderr !== "") {
        // bearer:disable javascript_lang_logger_leak
        logger.info({ stderr }, "The sandbox memory setup skipped a step");
      }
    } catch (error) {
      // bearer:disable javascript_lang_logger_leak
      logger.warn(
        { err: error },
        "Could not set up the sandbox swap and low-memory killer",
      );
    }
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

async function probe(vm: SandboxVm): Promise<string | undefined> {
  try {
    const result = await withTimeout(
      vm.exec(["true"]),
      HEALTH_TIMEOUT_MS,
      () => new Error("the health check timed out"),
    );
    return result.exitCode === 0
      ? undefined
      : `the health check exited with code ${String(result.exitCode)}`;
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
}

async function withTimeout<T>(
  work: Promise<T>,
  timeoutMs: number,
  timeoutError: () => Error,
): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      work,
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => {
          reject(timeoutError());
        }, timeoutMs);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}
