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
  Sandbox,
  SANDBOX_DAEMON_PATH,
  SandboxUnavailableError,
} from "@/server/sandbox/Sandbox";

class FakeVm implements SandboxVm {
  readonly commands: string[][] = [];
  readonly files = new Map<string, Uint8Array>();
  checkpoints = 0;
  closed = 0;
  failExec = false;

  exec(command: readonly string[]) {
    this.commands.push([...command]);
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
      stayAwake?: (vm: SandboxVm) => Promise<number>;
      stayAwakeLimitSeconds?: number;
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
    config = configSchema.parse({}).sandbox;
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
        sandboxTemp: `${longRoot}/scratch/sandbox`,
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
      "Use a DATA_DIR of at most 53 bytes",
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
      persistDir: paths.sandboxPersist,
      mountsDir: paths.mounts,
      uploadsDir: paths.uploads,
      appSkillsDir: paths.appSkills,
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
    expect(new TextDecoder().decode(vm?.files.get(SANDBOX_DAEMON_PATH))).toBe(
      "daemon-binary",
    );
    expect(sandbox.state).toBe("running");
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

  it("stays awake while kept awake, but does not delay closing", async () => {
    vi.useFakeTimers();
    await addImage("image-a");
    const sandbox = createSandbox({ closeTimeoutMs: 30_000 });
    await sandbox.ensureRunning();
    const release = sandbox.keepAwake();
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

  it("keeps running for as long as the stay-awake check asks", async () => {
    vi.useFakeTimers();
    await addImage("image-a");
    const answers = [120, 0];
    const stayAwake = vi.fn(() => Promise.resolve(answers.shift() ?? 0));
    const sandbox = createSandbox({ stayAwake, stayAwakeLimitSeconds: 600 });
    await sandbox.ensureRunning();

    await vi.advanceTimersByTimeAsync(60_000);
    expect(stayAwake).toHaveBeenCalledTimes(1);
    expect(stayAwake).toHaveBeenCalledWith(driver.vms[0]);
    expect(sandbox.state).toBe("running");

    await vi.advanceTimersByTimeAsync(119_000);
    expect(sandbox.state).toBe("running");

    await vi.advanceTimersByTimeAsync(1_000);
    expect(stayAwake).toHaveBeenCalledTimes(2);
    expect(sandbox.state).toBe("stopped");
  });

  it("stays awake at most the limit per idle period", async () => {
    vi.useFakeTimers();
    await addImage("image-a");
    const sandbox = createSandbox({
      stayAwake: () => Promise.resolve(300),
      stayAwakeLimitSeconds: 400,
    });
    await sandbox.ensureRunning();

    await vi.advanceTimersByTimeAsync(60_000 + 300_000);
    expect(sandbox.state).toBe("running");

    await vi.advanceTimersByTimeAsync(100_000);
    expect(sandbox.state).toBe("stopped");

    await sandbox.ensureRunning();
    sandbox.hold()();
    await vi.advanceTimersByTimeAsync(60_000 + 300_000);
    expect(sandbox.state).toBe("running");
  });

  it("gives a full stay-awake period again after a viewer closes", async () => {
    vi.useFakeTimers();
    await addImage("image-a");
    const sandbox = createSandbox({
      stayAwake: () => Promise.resolve(300),
      stayAwakeLimitSeconds: 400,
    });
    await sandbox.ensureRunning();
    await vi.advanceTimersByTimeAsync(60_000 + 300_000);

    sandbox.keepAwake()();
    await vi.advanceTimersByTimeAsync(60_000 + 300_000);
    expect(sandbox.state).toBe("running");

    await vi.advanceTimersByTimeAsync(100_000);
    expect(sandbox.state).toBe("stopped");
  });

  it("stops when the stay-awake check fails", async () => {
    vi.useFakeTimers();
    await addImage("image-a");
    const sandbox = createSandbox({
      stayAwake: () => Promise.reject(new Error("no browser")),
      stayAwakeLimitSeconds: 600,
    });
    await sandbox.ensureRunning();

    await vi.advanceTimersByTimeAsync(60_000);

    expect(sandbox.state).toBe("stopped");
  });

  it("does not stop when work starts during the stay-awake check", async () => {
    vi.useFakeTimers();
    await addImage("image-a");
    let answer: (seconds: number) => void = () => undefined;
    const sandbox = createSandbox({
      stayAwake: () =>
        new Promise((resolve) => {
          answer = resolve;
        }),
      stayAwakeLimitSeconds: 600,
    });
    await sandbox.ensureRunning();
    await vi.advanceTimersByTimeAsync(60_000);

    const release = sandbox.hold();
    answer(0);
    await vi.advanceTimersByTimeAsync(0);
    expect(sandbox.state).toBe("running");

    release();
    await vi.advanceTimersByTimeAsync(60_000);
    answer(0);
    await vi.advanceTimersByTimeAsync(0);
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
    expect(driver.vms[1]?.commands[0]?.join(" ")).not.toContain("chmod 4755");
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
