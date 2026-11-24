import { existsSync, writeFileSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { pino } from "pino";
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  type Mock,
  vi,
} from "vite-plus/test";

import { configSchema, type SandboxConfig } from "@/server/config";
import { ensureDataDirectories, getPaths, type Paths } from "@/server/paths";
import type {
  Accelerator,
  SandboxBootSource,
  SandboxDriver,
  SandboxVm,
  SandboxVmSettings,
} from "@/server/sandbox/driver";
import {
  MEMORY_SETUP_SCRIPT,
  Sandbox,
  SANDBOX_DAEMON_PATH,
  SANDBOX_DAEMON_WRAPPER_PATH,
  SandboxUnavailableError,
} from "@/server/sandbox/Sandbox";

class FakeVm implements SandboxVm {
  readonly commands: string[][] = [];
  readonly files = new Map<string, Uint8Array>();
  checkpoints = 0;
  closed = 0;
  kills = 0;
  salvages = 0;
  failExec = false;
  hang = false;
  failSalvage = false;
  diskMoves: string[] = [];

  exec(command: readonly string[]) {
    this.commands.push([...command]);
    if (this.hang && command[0] === "true") {
      return new Promise<never>(() => undefined);
    }
    return Promise.resolve(
      this.failExec
        ? { exitCode: 1, stdout: "", stderr: "broken" }
        : { exitCode: 0, stdout: "", stderr: "" },
    );
  }

  writeFile(path: string, data: Uint8Array) {
    this.files.set(path, data);
    return Promise.resolve();
  }

  enableSsh() {
    return Promise.resolve({
      host: "127.0.0.1",
      port: 2222,
      user: "root",
      identityFile: "/tmp/key",
    });
  }

  readonly ingressPorts: number[] = [];

  enableIngress(guestPort: number) {
    this.ingressPorts.push(guestPort);
    return Promise.resolve({ host: "127.0.0.1", port: 7000 + guestPort });
  }

  checkpoint(path: string) {
    this.checkpoints++;
    writeFileSync(path, this.buildId);
    return Promise.resolve();
  }

  kill() {
    this.kills++;
  }

  salvage(path: string) {
    this.salvages++;
    if (this.failSalvage) {
      return Promise.reject(new Error("rebase failed"));
    }
    writeFileSync(path, this.buildId);
    return Promise.resolve();
  }

  moveDisk(path: string) {
    this.diskMoves.push(path);
    writeFileSync(path, "overlay");
    return true;
  }

  close() {
    this.closed++;
    return Promise.resolve();
  }

  constructor(readonly buildId: string) {}
}

class FakeDriver implements SandboxDriver {
  readonly boots: { source: SandboxBootSource; settings: SandboxVmSettings }[] =
    [];
  readonly vms: FakeVm[] = [];
  failBoot: Error | undefined;
  failSetup = false;
  gate: Promise<void> | undefined;

  async checkpointImage(path: string) {
    return (await readFile(path, "utf8")).trim();
  }

  async boot(source: SandboxBootSource, settings: SandboxVmSettings) {
    this.boots.push({ source, settings });
    await (this.gate ?? Promise.resolve());
    if (this.failBoot !== undefined) {
      throw this.failBoot;
    }
    const buildId = source.imageDir.split("/").at(-1) ?? "";
    const vm = new FakeVm(buildId);
    vm.failExec = this.failSetup;
    this.vms.push(vm);
    return vm;
  }
}

const LINK_GUEST_COMMANDS = [
  "find /usr/local/bin -maxdepth 1 -type l -lname '/app/bin/*' -delete",
  'for file in /app/bin/*; do if [ -f "$file" ] && [ -x "$file" ]; then target=/usr/local/bin/${file##*/}; rm -rf "$target"; ln -s "$file" "$target"; fi; done',
].join("\n");

describe("Sandbox", () => {
  let paths: Paths;
  let driver: FakeDriver;
  let accelerator: Accelerator;
  let config: SandboxConfig;
  let leftovers: {
    stopVms: Mock<() => number[]>;
    removeFiles: Mock<() => string[]>;
    onExit: Mock<(listener: () => void) => void>;
  };
  const created: Sandbox[] = [];

  async function addImage(buildId: string, current = true) {
    const dir = join(paths.sandboxImages, buildId);
    await mkdir(dir, { recursive: true });
    await writeFile(join(dir, "manifest.json"), "{}");
    await writeFile(
      join(dir, "special-modes.txt"),
      "4755 /usr/bin/su\n2755 /usr/bin/chage\n",
    );
    if (current) {
      await writeFile(paths.sandboxCurrentImageFile, `${buildId}\n`);
    }
  }

  function createSandbox(
    options: {
      closeTimeoutMs?: number;
      platform?: NodeJS.Platform;
      ingressPort?: number;
      beforeStop?: (vm: SandboxVm) => Promise<void>;
      beforeStopTimeoutMs?: number;
      idleBlocker?: (vm: SandboxVm) => Promise<boolean>;
    } = {},
  ) {
    const sandbox = new Sandbox({
      ...options,
      driver,
      paths,
      config,
      logger: pino({ level: "silent" }),
      accelerator: () => accelerator,
      daemonFile: join(paths.root, "daemon"),
      leftovers,
    });
    created.push(sandbox);
    return sandbox;
  }

  beforeEach(async () => {
    paths = getPaths(await mkdtemp(join(tmpdir(), "ai-assistant-sandbox-")));
    ensureDataDirectories(paths);
    await writeFile(join(paths.root, "daemon"), "daemon-binary");
    driver = new FakeDriver();
    accelerator = { available: true, accel: "kvm" };
    config = configSchema.parse({ sandbox: { idleStopSeconds: 60 } }).sandbox;
    leftovers = {
      stopVms: vi.fn(() => []),
      removeFiles: vi.fn(() => []),
      onExit: vi.fn(),
    };
  });

  afterEach(async () => {
    vi.useRealTimers();
    await Promise.all(created.splice(0).map((sandbox) => sandbox.close()));
    await rm(paths.root, { recursive: true, force: true });
  });

  it("is unavailable until an image is built", async () => {
    const sandbox = createSandbox();

    await expect(sandbox.ensureRunning()).rejects.toThrow(
      SandboxUnavailableError,
    );
    await expect(sandbox.ensureRunning()).rejects.toThrow("sandbox:build");
    expect(driver.boots).toHaveLength(0);
  });

  it("is unavailable without hardware acceleration unless allowed", async () => {
    await addImage("image-a");
    accelerator = { available: false, reason: "/dev/kvm is missing" };

    await expect(createSandbox().ensureRunning()).rejects.toThrow(
      "/dev/kvm is missing",
    );

    config = { ...config, allowSoftwareEmulation: true };
    await createSandbox().ensureRunning();
    expect(driver.boots[0]?.settings.accel).toBeUndefined();
  });

  it("is unavailable on Linux when the socket paths would be too long", async () => {
    await addImage("image-a");
    const longRoot = `/${"d".repeat(60)}`;
    const sandbox = new Sandbox({
      driver,
      paths: {
        ...paths,
        root: longRoot,
        sandboxTemp: `${longRoot}/local/tmp`,
      },
      config,
      logger: pino({ level: "silent" }),
      accelerator: () => accelerator,
      daemonFile: join(paths.root, "daemon"),
      leftovers,
      platform: "linux",
    });
    created.push(sandbox);

    await expect(sandbox.ensureRunning()).rejects.toThrow(
      "Use a DATA_DIR of at most 59 bytes",
    );
    expect(driver.boots).toHaveLength(0);
  });

  it("boots once for concurrent callers and prepares the machine", async () => {
    await addImage("image-a");
    const sandbox = createSandbox();

    const [first, second] = await Promise.all([
      sandbox.ensureRunning(),
      sandbox.ensureRunning(),
    ]);

    expect(first).toEqual(second);
    expect(driver.boots).toHaveLength(1);
    expect(driver.boots[0]?.source).toEqual({
      kind: "image",
      imageDir: join(paths.sandboxImages, "image-a"),
    });
    expect(driver.boots[0]?.settings).toMatchObject({
      accel: "kvm",
      memory: "2G",
      cpus: 2,
      diskSize: "16G",
      workspaceDir: paths.workspace,
      mountsDir: paths.mounts,
      skillsDir: paths.skills,
      browserDir: paths.browserProfile,
      uploadsDir: paths.uploads,
      docsDir: paths.docs,
      appBinDir: paths.appBin,
    });
    const vm = driver.vms[0];
    const setup = vm?.commands[0]?.join(" ") ?? "";
    expect(setup).toContain(
      "if [ -e /usr/bin/su ]; then chmod 4755 /usr/bin/su; fi",
    );
    expect(setup).toContain(
      "if [ -e /usr/bin/chage ]; then chmod 2755 /usr/bin/chage; fi",
    );
    expect(setup).toContain("hostname sandbox");
    expect(setup).toContain(LINK_GUEST_COMMANDS);
    expect(new TextDecoder().decode(vm?.files.get(SANDBOX_DAEMON_PATH))).toBe(
      "daemon-binary",
    );
    expect(
      new TextDecoder().decode(vm?.files.get(SANDBOX_DAEMON_WRAPPER_PATH)),
    ).toBe(
      `#!/bin/sh\necho 0 > /proc/self/oom_score_adj\nexec ${SANDBOX_DAEMON_PATH} "$@"\n`,
    );
    expect(vm?.commands).toContainEqual([
      "chmod",
      "755",
      SANDBOX_DAEMON_PATH,
      SANDBOX_DAEMON_WRAPPER_PATH,
    ]);
    expect(vm?.commands).toContainEqual(["/bin/sh", "-c", MEMORY_SETUP_SCRIPT]);
    expect(sandbox.state).toBe("running");
  });

  it("sets up swap, the low-memory killer and OOM priorities", () => {
    expect(MEMORY_SETUP_SCRIPT).toContain("load_module zram");
    expect(MEMORY_SETUP_SCRIPT).toContain("echo zstd > /sys/block/zram0");
    expect(MEMORY_SETUP_SCRIPT).toContain("swapon -p 100 /dev/zram0");
    expect(MEMORY_SETUP_SCRIPT).toContain("sysctl -q -w vm.swappiness=100");
    expect(MEMORY_SETUP_SCRIPT).toContain(
      "for name in sandboxd sandboxssh sandboxfs sandboxingress; do",
    );
    expect(MEMORY_SETUP_SCRIPT).toContain("/run/sshd.pid");
    expect(MEMORY_SETUP_SCRIPT).toContain(
      "setsid earlyoom -m 5 -s 10 --prefer '^(chromium|chrome)' --avoid '^(sandboxd|sandboxssh|sandboxfs|sandboxingress|sshd|sshd-session|pi-env)$'",
    );
  });

  it("starts when the memory setup fails, and logs a warning", async () => {
    await addImage("image-a");
    const warn = vi.fn();
    const logger = pino({ level: "silent" });
    logger.warn = warn;
    const sandbox = new Sandbox({
      driver,
      paths,
      config,
      logger,
      accelerator: () => accelerator,
      daemonFile: join(paths.root, "daemon"),
      leftovers,
    });
    created.push(sandbox);
    const boot = driver.boot.bind(driver);
    driver.boot = async (source, settings) => {
      const vm = await boot(source, settings);
      const exec = vm.exec.bind(vm);
      vm.exec = (command) =>
        command[2] === MEMORY_SETUP_SCRIPT
          ? Promise.resolve({ exitCode: 1, stdout: "", stderr: "no zram" })
          : exec(command);
      return vm;
    };

    await sandbox.ensureRunning();

    expect(sandbox.state).toBe("running");
    expect(warn).toHaveBeenCalledWith(
      { exitCode: 1, stderr: "no zram" },
      "Could not set up the sandbox swap and low-memory killer",
    );
  });

  it("tries again after a failed boot", async () => {
    await addImage("image-a");
    const sandbox = createSandbox();
    driver.failBoot = new Error("qemu failed");

    await expect(sandbox.ensureRunning()).rejects.toThrow(
      "The sandbox is unavailable: it failed to start",
    );
    expect(sandbox.state).toBe("stopped");

    driver.failBoot = undefined;
    await sandbox.ensureRunning();
    expect(driver.boots).toHaveLength(2);
  });

  it("closes the VM when the setup fails", async () => {
    await addImage("image-a");
    driver.failSetup = true;

    await expect(createSandbox().ensureRunning()).rejects.toThrow(
      "failed to start",
    );
    expect(driver.vms[0]?.closed).toBe(1);
  });

  it("saves and stops after the idle time, but not while held", async () => {
    vi.useFakeTimers();
    await addImage("image-a");
    const sandbox = createSandbox();
    const onStop = vi.fn();
    sandbox.onStop(onStop);
    const release = sandbox.hold();
    await sandbox.ensureRunning();

    await vi.advanceTimersByTimeAsync(120_000);
    expect(sandbox.state).toBe("running");

    release();
    await vi.advanceTimersByTimeAsync(59_000);
    expect(sandbox.state).toBe("running");

    await vi.advanceTimersByTimeAsync(1_000);
    expect(sandbox.state).toBe("stopped");
    expect(driver.vms[0]?.checkpoints).toBe(1);
    expect(onStop).toHaveBeenCalledTimes(1);
    expect(existsSync(paths.sandboxRootDisk)).toBe(true);
  });

  it("stays up while the idle blocker reports open tabs, and checks again", async () => {
    vi.useFakeTimers();
    await addImage("image-a");
    let tabs = true;
    const idleBlocker = vi.fn((vm: SandboxVm) => {
      expect(vm).toBe(driver.vms[0]);
      return Promise.resolve(tabs);
    });
    const sandbox = createSandbox({ idleBlocker });
    await sandbox.ensureRunning();

    await vi.advanceTimersByTimeAsync(60_000);
    expect(idleBlocker).toHaveBeenCalledTimes(1);
    expect(sandbox.state).toBe("running");

    await vi.advanceTimersByTimeAsync(60_000);
    expect(idleBlocker).toHaveBeenCalledTimes(2);
    expect(sandbox.state).toBe("running");

    tabs = false;
    await vi.advanceTimersByTimeAsync(60_000);
    expect(idleBlocker).toHaveBeenCalledTimes(3);
    expect(sandbox.state).toBe("stopped");
    expect(driver.vms[0]?.checkpoints).toBe(1);
  });

  it("stays up and checks again when the idle blocker fails", async () => {
    vi.useFakeTimers();
    await addImage("image-a");
    let fail = true;
    const idleBlocker = vi.fn(() =>
      fail ? Promise.reject(new Error("bad output")) : Promise.resolve(false),
    );
    const sandbox = createSandbox({ idleBlocker });
    await sandbox.ensureRunning();

    await vi.advanceTimersByTimeAsync(60_000);
    expect(sandbox.state).toBe("running");
    expect(driver.vms[0]?.kills).toBe(0);

    fail = false;
    await vi.advanceTimersByTimeAsync(60_000);
    expect(idleBlocker).toHaveBeenCalledTimes(2);
    expect(sandbox.state).toBe("stopped");
  });

  it("stops after the idle blocker fails three times in a row", async () => {
    vi.useFakeTimers();
    await addImage("image-a");
    const idleBlocker = vi.fn(() => Promise.reject(new Error("bad output")));
    const sandbox = createSandbox({ idleBlocker });
    await sandbox.ensureRunning();

    await vi.advanceTimersByTimeAsync(120_000);
    expect(sandbox.state).toBe("running");

    await vi.advanceTimersByTimeAsync(60_000);
    expect(idleBlocker).toHaveBeenCalledTimes(3);
    expect(sandbox.state).toBe("stopped");
    expect(driver.vms[0]?.kills).toBe(0);
  });

  it("recovers the machine when the idle blocker hangs and the machine does not answer", async () => {
    vi.useFakeTimers();
    await addImage("image-a");
    const sandbox = createSandbox({
      idleBlocker: () => new Promise<boolean>(() => undefined),
    });
    await sandbox.ensureRunning();
    const vm = driver.vms[0];
    if (vm === undefined) {
      throw new Error("no VM");
    }
    vm.hang = true;

    await vi.advanceTimersByTimeAsync(60_000 + 10_000);
    expect(vm.kills).toBe(0);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(sandbox.state).toBe("stopped");
    expect(vm.kills).toBe(1);
    expect(vm.salvages).toBe(1);
  });

  it("does not stop when the machine is used during the health check after a slow idle check", async () => {
    vi.useFakeTimers();
    await addImage("image-a");
    const sandbox = createSandbox({
      idleBlocker: () => new Promise<boolean>(() => undefined),
    });
    await sandbox.ensureRunning();
    const vm = driver.vms[0];
    if (vm === undefined) {
      throw new Error("no VM");
    }
    let answer: () => void = () => undefined;
    vm.exec = (command) => {
      vm.commands.push([...command]);
      return command[0] === "true"
        ? new Promise((resolve) => {
            answer = () => {
              resolve({ exitCode: 0, stdout: "", stderr: "" });
            };
          })
        : Promise.resolve({ exitCode: 0, stdout: "", stderr: "" });
    };

    await vi.advanceTimersByTimeAsync(60_000 + 10_000);
    const release = sandbox.hold();
    answer();
    await vi.advanceTimersByTimeAsync(0);

    expect(sandbox.state).toBe("running");
    expect(vm.checkpoints).toBe(0);
    release();
  });

  it("does not stop when the machine is used during the idle check", async () => {
    vi.useFakeTimers();
    await addImage("image-a");
    let answer: (open: boolean) => void = () => undefined;
    const sandbox = createSandbox({
      idleBlocker: () =>
        new Promise<boolean>((resolve) => {
          answer = resolve;
        }),
    });
    await sandbox.ensureRunning();

    await vi.advanceTimersByTimeAsync(60_000);
    const release = sandbox.hold();
    answer(false);
    await vi.advanceTimersByTimeAsync(0);

    expect(sandbox.state).toBe("running");
    release();
  });

  it("opens the ingress and reports the running machine", async () => {
    await addImage("image-a");
    const sandbox = createSandbox({ ingressPort: 6901 });

    expect(sandbox.running()).toBeUndefined();
    await sandbox.ensureRunning();

    const running = sandbox.running();
    expect(driver.vms[0]?.ingressPorts).toEqual([6901]);
    expect(running?.ingress).toEqual({ host: "127.0.0.1", port: 13901 });
    expect(running?.imageDir).toBe(join(paths.sandboxImages, "image-a"));
    await running?.exec(["echo", "hello"]);
    expect(driver.vms[0]?.commands.at(-1)).toEqual(["echo", "hello"]);
  });

  it("does not open an ingress without a port", async () => {
    await addImage("image-a");
    const sandbox = createSandbox();
    await sandbox.ensureRunning();

    expect(driver.vms[0]?.ingressPorts).toEqual([]);
    expect(sandbox.running()?.ingress).toBeUndefined();
  });

  it("prepares the machine before each save", async () => {
    await addImage("image-a");
    const order: string[] = [];
    const sandbox = createSandbox({
      beforeStop: (vm) => {
        expect(vm).toBe(driver.vms[0]);
        order.push(`before:${String(driver.vms[0]?.checkpoints)}`);
        return Promise.resolve();
      },
    });
    await sandbox.ensureRunning();

    await sandbox.close();

    expect(order).toEqual(["before:0"]);
    expect(driver.vms[0]?.checkpoints).toBe(1);
    expect(sandbox.running()).toBeUndefined();
  });

  it("saves even when the preparation fails or hangs", async () => {
    await addImage("image-a");
    const failing = createSandbox({
      beforeStop: () => Promise.reject(new Error("browser stuck")),
    });
    await failing.ensureRunning();
    await failing.close();
    expect(driver.vms[0]?.checkpoints).toBe(1);

    const hanging = createSandbox({
      beforeStop: () => new Promise(() => undefined),
      beforeStopTimeoutMs: 10,
    });
    await hanging.ensureRunning();
    await hanging.close();
    expect(driver.vms[1]?.checkpoints).toBe(1);
  });

  it("stays up for a viewer, but does not delay closing", async () => {
    vi.useFakeTimers();
    await addImage("image-a");
    const sandbox = createSandbox({ closeTimeoutMs: 30_000 });
    await sandbox.ensureRunning();
    const release = sandbox.holdForViewer();
    const stopped = vi.fn(release);
    sandbox.onStop(stopped);

    await vi.advanceTimersByTimeAsync(600_000);
    expect(sandbox.state).toBe("running");

    const closing = sandbox.close();
    await vi.advanceTimersByTimeAsync(0);
    await closing;
    expect(stopped).toHaveBeenCalledTimes(1);
    expect(sandbox.state).toBe("closed");
    expect(driver.vms[0]?.checkpoints).toBe(1);
  });

  it("stays up until the keep-awake time, then stops", async () => {
    vi.useFakeTimers();
    await addImage("image-a");
    const sandbox = createSandbox();
    await sandbox.ensureRunning();
    const until = new Date(Date.now() + 600_000);
    sandbox.keepAwakeUntil(until);
    expect(sandbox.awakeUntil()).toEqual(until);

    await vi.advanceTimersByTimeAsync(599_000);
    expect(sandbox.state).toBe("running");

    await vi.advanceTimersByTimeAsync(1_000);
    expect(sandbox.state).toBe("stopped");
    expect(sandbox.awakeUntil()).toBeUndefined();
  });

  it("waits the idle time after a use near the end of the keep-awake time", async () => {
    vi.useFakeTimers();
    await addImage("image-a");
    const sandbox = createSandbox();
    await sandbox.ensureRunning();
    sandbox.keepAwakeUntil(new Date(Date.now() + 120_000));

    await vi.advanceTimersByTimeAsync(100_000);
    sandbox.hold()();
    await vi.advanceTimersByTimeAsync(59_000);
    expect(sandbox.state).toBe("running");

    await vi.advanceTimersByTimeAsync(1_000);
    expect(sandbox.state).toBe("stopped");
  });

  it("stops after the idle time once the keep-awake time is cleared", async () => {
    vi.useFakeTimers();
    await addImage("image-a");
    const sandbox = createSandbox();
    await sandbox.ensureRunning();
    sandbox.keepAwakeUntil(new Date(Date.now() + 600_000));
    await vi.advanceTimersByTimeAsync(30_000);

    sandbox.keepAwakeUntil(undefined);
    expect(sandbox.awakeUntil()).toBeUndefined();
    await vi.advanceTimersByTimeAsync(59_000);
    expect(sandbox.state).toBe("running");

    await vi.advanceTimersByTimeAsync(1_000);
    expect(sandbox.state).toBe("stopped");
  });

  it("resumes from the saved disk on the next use", async () => {
    vi.useFakeTimers();
    await addImage("image-a");
    const sandbox = createSandbox();
    await sandbox.ensureRunning();
    await vi.advanceTimersByTimeAsync(60_000);
    await addImage("image-b");

    await sandbox.ensureRunning();

    expect(driver.boots[1]?.source).toEqual({
      kind: "checkpoint",
      path: paths.sandboxRootDisk,
      imageDir: join(paths.sandboxImages, "image-a"),
    });
    const setup = driver.vms[1]?.commands[0]?.join(" ") ?? "";
    expect(setup).not.toContain("chmod 4755");
    expect(setup).toContain(LINK_GUEST_COMMANDS);
  });

  it("cleans up after an earlier run once, before the first boot", async () => {
    vi.useFakeTimers();
    await addImage("image-a");
    const boot = vi.spyOn(driver, "boot");
    const sandbox = createSandbox();

    await sandbox.ensureRunning();
    await vi.advanceTimersByTimeAsync(60_000);
    await sandbox.ensureRunning();

    expect(driver.boots).toHaveLength(2);
    expect(leftovers.stopVms).toHaveBeenCalledTimes(1);
    expect(leftovers.removeFiles).toHaveBeenCalledTimes(1);
    expect(leftovers.onExit).toHaveBeenCalledTimes(1);
    const order = (mock: Mock) => mock.mock.invocationCallOrder[0] ?? 0;
    expect(order(leftovers.stopVms)).toBeLessThan(order(leftovers.removeFiles));
    expect(order(leftovers.removeFiles)).toBeLessThan(order(boot));
  });

  it("starts fresh when the image of the saved disk is missing", async () => {
    await addImage("image-b");
    await writeFile(paths.sandboxRootDisk, "image-a");

    await createSandbox().ensureRunning();

    expect(driver.boots[0]?.source).toEqual({
      kind: "image",
      imageDir: join(paths.sandboxImages, "image-b"),
    });
    expect(existsSync(paths.sandboxRootDisk)).toBe(false);
    expect(await readFile(`${paths.sandboxRootDisk}.orphaned`, "utf8")).toBe(
      "image-a",
    );
  });

  it("saves once on close and refuses to start afterwards", async () => {
    await addImage("image-a");
    const sandbox = createSandbox();
    await sandbox.ensureRunning();

    await Promise.all([sandbox.close(), sandbox.close()]);

    expect(driver.vms[0]?.checkpoints).toBe(1);
    expect(sandbox.state).toBe("closed");
    await expect(sandbox.ensureRunning()).rejects.toThrow("shutting down");
  });

  it("waits for operations in flight before saving on close", async () => {
    await addImage("image-a");
    const sandbox = createSandbox();
    await sandbox.ensureRunning();
    const release = sandbox.hold();

    const closing = sandbox.close();
    await Promise.resolve();
    expect(driver.vms[0]?.checkpoints).toBe(0);

    release();
    await closing;
    expect(driver.vms[0]?.checkpoints).toBe(1);
  });

  it("saves on close after a timeout when an operation never ends", async () => {
    vi.useFakeTimers();
    await addImage("image-a");
    const sandbox = createSandbox({ closeTimeoutMs: 1_000 });
    await sandbox.ensureRunning();
    sandbox.hold();

    const closing = sandbox.close();
    await vi.advanceTimersByTimeAsync(1_000);
    await closing;

    expect(driver.vms[0]?.checkpoints).toBe(1);
    expect(sandbox.state).toBe("closed");
  });

  it("does not boot again once closing has started", async () => {
    vi.useFakeTimers();
    await addImage("image-a");
    const sandbox = createSandbox();
    await sandbox.ensureRunning();
    const vm = driver.vms[0];
    if (vm === undefined) {
      throw new Error("no VM");
    }
    let finishSave: () => void = () => undefined;
    const save = vm.checkpoint.bind(vm);
    vm.checkpoint = (path) =>
      new Promise<void>((resolve) => {
        finishSave = () => {
          void save(path).then(resolve);
        };
      });
    await vi.advanceTimersByTimeAsync(60_000);
    expect(sandbox.state).toBe("stopping");

    const waiting = sandbox.ensureRunning();
    const closing = sandbox.close();
    finishSave();

    await expect(waiting).rejects.toThrow("shutting down");
    await closing;
    expect(driver.boots).toHaveLength(1);
    expect(sandbox.state).toBe("closed");
  });

  it("refuses to join a boot once closing has started", async () => {
    await addImage("image-a");
    let openGate: () => void = () => undefined;
    driver.gate = new Promise((resolve) => {
      openGate = resolve;
    });
    const sandbox = createSandbox();
    const first = sandbox.ensureRunning();

    const closing = sandbox.close();
    await expect(sandbox.ensureRunning()).rejects.toThrow("shutting down");
    openGate();
    await first;
    await closing;

    expect(driver.boots).toHaveLength(1);
    expect(driver.vms[0]?.checkpoints).toBe(1);
    expect(sandbox.state).toBe("closed");
  });

  describe("hang recovery", () => {
    async function runningVm(sandbox: Sandbox) {
      await sandbox.ensureRunning();
      const vm = driver.vms.at(-1);
      if (vm === undefined) {
        throw new Error("no VM");
      }
      return vm;
    }

    it("reports a healthy or stopped machine", async () => {
      await addImage("image-a");
      const sandbox = createSandbox();
      expect(await sandbox.checkHealth()).toBe("stopped");

      const vm = await runningVm(sandbox);
      expect(await sandbox.checkHealth()).toBe("ok");
      expect(vm.commands.at(-1)).toEqual(["true"]);
      expect(vm.kills).toBe(0);
    });

    it("kills and saves a hung machine, then boots again on the next use", async () => {
      vi.useFakeTimers();
      await addImage("image-a");
      const sandbox = createSandbox();
      const onStop = vi.fn();
      const onRecovered = vi.fn();
      sandbox.onStop(onStop);
      sandbox.onRecovered(onRecovered);
      const vm = await runningVm(sandbox);
      vm.hang = true;

      const first = sandbox.checkHealth();
      const second = sandbox.checkHealth();
      expect(second).toBe(first);
      await vi.advanceTimersByTimeAsync(10_000);

      expect(await first).toBe("recovered");
      expect(vm.commands.filter(([name]) => name === "true")).toHaveLength(1);
      expect(vm.kills).toBe(1);
      expect(vm.salvages).toBe(1);
      expect(vm.checkpoints).toBe(0);
      expect(onStop).toHaveBeenCalledTimes(1);
      expect(onRecovered).toHaveBeenCalledWith("the health check timed out");
      expect(sandbox.state).toBe("stopped");
      expect(await readFile(paths.sandboxRootDisk, "utf8")).toBe("image-a");

      await sandbox.ensureRunning();
      expect(driver.boots).toHaveLength(2);
      expect(driver.boots[1]?.source.kind).toBe("checkpoint");
    });

    it("recovers a machine whose health check fails", async () => {
      await addImage("image-a");
      const sandbox = createSandbox();
      const vm = await runningVm(sandbox);
      vm.failExec = true;

      expect(await sandbox.checkHealth()).toBe("recovered");
      expect(vm.kills).toBe(1);
    });

    it("recovers when the save times out", async () => {
      vi.useFakeTimers();
      await addImage("image-a");
      const sandbox = createSandbox();
      const onRecovered = vi.fn();
      sandbox.onRecovered(onRecovered);
      const vm = await runningVm(sandbox);
      vm.checkpoint = () => new Promise<void>(() => undefined);

      await vi.advanceTimersByTimeAsync(60_000);
      expect(sandbox.state).toBe("stopping");
      await vi.advanceTimersByTimeAsync(120_000);

      expect(sandbox.state).toBe("stopped");
      expect(vm.kills).toBe(1);
      expect(vm.salvages).toBe(1);
      expect(onRecovered).toHaveBeenCalledWith("the save timed out");
    });

    it("recovers when the browser stop times out and the machine does not answer", async () => {
      vi.useFakeTimers();
      await addImage("image-a");
      const sandbox = createSandbox({
        beforeStop: () => new Promise(() => undefined),
        beforeStopTimeoutMs: 1_000,
      });
      const vm = await runningVm(sandbox);
      vm.hang = true;

      const closing = sandbox.close();
      await vi.advanceTimersByTimeAsync(11_000);
      await closing;

      expect(vm.kills).toBe(1);
      expect(vm.salvages).toBe(1);
      expect(vm.checkpoints).toBe(0);
    });

    it("saves normally when the browser stop times out but the machine answers", async () => {
      await addImage("image-a");
      const sandbox = createSandbox({
        beforeStop: () => new Promise(() => undefined),
        beforeStopTimeoutMs: 10,
      });
      const vm = await runningVm(sandbox);

      await sandbox.close();

      expect(vm.kills).toBe(0);
      expect(vm.checkpoints).toBe(1);
    });

    it("moves the disk aside when it cannot be saved", async () => {
      await addImage("image-a");
      const sandbox = createSandbox();
      const vm = await runningVm(sandbox);
      vm.failExec = true;
      vm.failSalvage = true;

      expect(await sandbox.checkHealth()).toBe("recovered");

      expect(vm.diskMoves).toEqual([paths.sandboxCrashedRootDisk]);
      expect(vm.closed).toBe(1);
      expect(existsSync(paths.sandboxRootDisk)).toBe(false);
      await sandbox.ensureRunning();
      expect(driver.boots[1]?.source.kind).toBe("image");
    });

    it("checks the health while the machine runs", async () => {
      vi.useFakeTimers();
      config = { ...config, idleStopSeconds: 3600 };
      await addImage("image-a");
      const sandbox = createSandbox();
      const vm = await runningVm(sandbox);
      const checks = () => vm.commands.filter(([name]) => name === "true");

      await vi.advanceTimersByTimeAsync(5 * 60_000 - 1);
      expect(checks()).toHaveLength(0);
      await vi.advanceTimersByTimeAsync(1);
      expect(checks()).toHaveLength(1);
      await vi.advanceTimersByTimeAsync(5 * 60_000);
      expect(checks()).toHaveLength(2);

      await sandbox.close();
      await vi.advanceTimersByTimeAsync(10 * 60_000);
      expect(checks()).toHaveLength(2);
    });
  });

  it("closes the VM when saving fails", async () => {
    await addImage("image-a");
    const sandbox = createSandbox();
    await sandbox.ensureRunning();
    const vm = driver.vms[0];
    if (vm === undefined) {
      throw new Error("no VM");
    }
    vm.checkpoint = () => Promise.reject(new Error("disk full"));

    await sandbox.close();

    expect(vm.closed).toBe(1);
  });
});
