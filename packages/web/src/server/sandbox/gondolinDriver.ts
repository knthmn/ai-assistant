import { execFileSync } from "node:child_process";
import {
  accessSync,
  constants,
  copyFileSync,
  existsSync,
  renameSync,
  rmSync,
} from "node:fs";
import { setTimeout as sleep } from "node:timers/promises";

import type { Paths } from "../paths.ts";
import {
  BROWSER_PROXY_HOST,
  BROWSER_PROXY_PORT,
  type BrowserProxy,
  startBrowserProxy,
} from "./browserProxy.ts";
import type {
  Accelerator,
  ExecResult,
  SandboxDriver,
  SandboxVm,
} from "./driver.ts";
import {
  configureGondolinState,
  type GondolinStatePaths,
} from "./gondolinState.ts";
import type { SecretHookSource } from "./secretHooks.ts";
import { createVmHttpHooks } from "./vmHttpHooks.ts";
import { vmMounts } from "./vmMounts.ts";
import { TMP_VM_DIR } from "./vmPaths.ts";

type Gondolin = typeof import("@earendil-works/gondolin");
type Vm = InstanceType<Gondolin["VM"]>;
type VmInternals = { rootDisk: { path: string } | null };

const EXIT_WAIT_MS = 5_000;

export function createGondolinDriver(
  paths: GondolinStatePaths &
    Pick<Paths, "sandboxGondolinCerts" | "sandboxTemp">,
  secrets: SecretHookSource,
  appOrigin: string,
  allowedInternalHosts: readonly string[] = [],
): SandboxDriver {
  configureGondolinState(paths);
  process.env["TMPDIR"] = paths.sandboxTemp;
  const mitmCertDir = paths.sandboxGondolinCerts;
  let sdk: Promise<Gondolin> | undefined;
  const loadSdk = () => (sdk ??= import("@earendil-works/gondolin"));
  let httpHooks: ReturnType<typeof createVmHttpHooks> | undefined;
  let browserProxy: Promise<BrowserProxy> | undefined;

  return {
    async checkpointImage(path) {
      const { VmCheckpoint } = await loadSdk();
      return VmCheckpoint.load(path).guestAssetBuildId;
    },
    async boot(source, settings) {
      const gondolin = await loadSdk();
      const { VM, VmCheckpoint, RealFSProvider, ReadonlyProvider } = gondolin;
      httpHooks ??= createVmHttpHooks(gondolin, secrets, {
        origin: appOrigin,
        allowedInternalHosts,
      });
      browserProxy ??= startBrowserProxy({
        origin: appOrigin,
        allowedInternalHosts,
      }).catch((error: unknown) => {
        browserProxy = undefined;
        throw error;
      });
      const { port: proxyPort } = await browserProxy;
      const options = {
        sandbox: {
          imagePath: source.imageDir,
          mitmCertDir,
          ...(settings.accel === undefined ? {} : { accel: settings.accel }),
        },
        rootfs: { size: settings.diskSize },
        tmpfs: { [TMP_VM_DIR]: { size: "25%" } },
        memory: settings.memory,
        cpus: settings.cpus,
        vfs: {
          mounts: Object.fromEntries(
            Object.entries(vmMounts(settings)).map(([path, mount]) => {
              const provider = new RealFSProvider(mount.hostDir);
              return [
                path,
                mount.readOnly ? new ReadonlyProvider(provider) : provider,
              ];
            }),
          ),
        },
        sessionLabel: "ai-assistant",
        httpHooks,
        dns: {
          mode: "synthetic" as const,
          syntheticHostMapping: "per-host" as const,
        },
        tcp: {
          hosts: {
            [`${BROWSER_PROXY_HOST}:${String(BROWSER_PROXY_PORT)}`]: `127.0.0.1:${String(proxyPort)}`,
          },
        },
      };
      const vm: Vm =
        source.kind === "checkpoint"
          ? await VmCheckpoint.load(source.path).resume<Vm>(options)
          : await VM.create(options);
      return wrapVm(vm);
    },
  };
}

function wrapVm(vm: Vm): SandboxVm {
  let closeSsh: (() => Promise<void>) | undefined;
  let closeIngress: (() => Promise<void>) | undefined;
  const releaseSsh = async () => {
    const close = closeSsh;
    closeSsh = undefined;
    await close?.();
  };
  const releaseIngress = async () => {
    const close = closeIngress;
    closeIngress = undefined;
    await close?.();
  };
  let saving: Promise<void> | undefined;
  const save = (path: string) =>
    (saving ??= (async () => {
      await releaseIngress();
      await releaseSsh();
      await vm.checkpoint(path);
    })());
  return {
    async exec(command) {
      const result = await vm.exec([...command]);
      return {
        exitCode: result.exitCode,
        stdout: result.stdout,
        stderr: result.stderr,
      } satisfies ExecResult;
    },
    async writeFile(path, data) {
      await vm.fs.writeFile(path, data);
    },
    async enableSsh() {
      const access = await vm.enableSsh({ user: "root" });
      closeSsh = () => access.close();
      return {
        host: access.host,
        port: access.port,
        user: access.user,
        identityFile: access.identityFile,
      };
    },
    async enableIngress(guestPort) {
      vm.setIngressRoutes([
        { prefix: "/", port: guestPort, stripPrefix: true },
      ]);
      const access = await vm.enableIngress({ listenHost: "127.0.0.1" });
      closeIngress = () => access.close();
      return { host: access.host, port: access.port };
    },
    async checkpoint(path) {
      await save(path);
    },
    kill() {
      const pid = vm.getHostPid();
      if (pid !== null) {
        process.kill(pid, "SIGKILL");
      }
    },
    async salvage(path) {
      const deadline = Date.now() + EXIT_WAIT_MS;
      while (vm.getHostPid() !== null && Date.now() < deadline) {
        await sleep(50);
      }
      await save(path);
    },
    moveDisk(path) {
      const disk = (vm as unknown as VmInternals).rootDisk?.path;
      if (disk === undefined || !existsSync(disk)) {
        return false;
      }
      try {
        renameSync(disk, path);
      } catch {
        copyFileSync(disk, path);
        rmSync(disk, { force: true });
      }
      return true;
    },
    async close() {
      await releaseIngress().catch(() => undefined);
      await releaseSsh().catch(() => undefined);
      await vm.close();
    },
  };
}

export function detectAccelerator(): Accelerator {
  if (process.platform === "darwin") {
    try {
      const support = execFileSync("sysctl", ["-n", "kern.hv_support"], {
        encoding: "utf8",
      }).trim();
      return support === "1"
        ? { available: true, accel: "hvf" }
        : { available: false, reason: "This Mac does not support HVF" };
    } catch {
      return { available: false, reason: "Could not check HVF support" };
    }
  }
  if (process.platform === "linux") {
    try {
      accessSync("/dev/kvm", constants.R_OK | constants.W_OK);
      return { available: true, accel: "kvm" };
    } catch {
      return {
        available: false,
        reason: "/dev/kvm is missing or not readable and writable",
      };
    }
  }
  return {
    available: false,
    reason: `Hardware acceleration is not supported on ${process.platform}`,
  };
}
