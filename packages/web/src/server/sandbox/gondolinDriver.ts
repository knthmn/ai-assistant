import { execFileSync } from "node:child_process";
import { accessSync, constants } from "node:fs";

import type { Logger } from "pino";

import type { Paths } from "../paths.ts";
import { createAppBlockingHooks } from "./appBlockHooks.ts";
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
import { createSecretHttpHooks, type SecretHookSource } from "./secretHooks.ts";
import { APP_SKILLS_VM_DIR } from "./vmPaths.ts";

type Gondolin = typeof import("@earendil-works/gondolin");
type Vm = InstanceType<Gondolin["VM"]>;

export function createGondolinDriver(
  paths: GondolinStatePaths &
    Pick<Paths, "sandboxGondolinCerts" | "sandboxTemp">,
  secrets: SecretHookSource,
  appOrigin: string,
  logger: Pick<Logger, "warn">,
): SandboxDriver {
  configureGondolinState(paths);
  process.env["TMPDIR"] = paths.sandboxTemp;
  const mitmCertDir = paths.sandboxGondolinCerts;
  let sdk: Promise<Gondolin> | undefined;
  const loadSdk = () => (sdk ??= import("@earendil-works/gondolin"));
  let httpHooks: ReturnType<typeof createAppBlockingHooks> | undefined;

  return {
    async checkpointImage(path) {
      const { VmCheckpoint } = await loadSdk();
      return VmCheckpoint.load(path).guestAssetBuildId;
    },
    async boot(source, settings) {
      const gondolin = await loadSdk();
      const { VM, VmCheckpoint, RealFSProvider, ReadonlyProvider } = gondolin;
      httpHooks ??= createAppBlockingHooks(
        createSecretHttpHooks(gondolin, secrets),
        {
          origin: appOrigin,
          onLookupError: (error) => {
            // bearer:disable javascript_lang_logger_leak
            logger.warn(
              { err: error },
              "Could not resolve the app host name; the sandbox may block network access until it resolves",
            );
          },
        },
      );
      const options = {
        sandbox: {
          imagePath: source.imageDir,
          mitmCertDir,
          ...(settings.accel === undefined ? {} : { accel: settings.accel }),
        },
        rootfs: { size: settings.diskSize },
        tmpfs: { "/tmp": { size: "50%" } },
        memory: settings.memory,
        cpus: settings.cpus,
        vfs: {
          mounts: {
            "/persist": new RealFSProvider(settings.persistDir),
            "/mounts": new RealFSProvider(settings.mountsDir),
            "/uploads": new ReadonlyProvider(
              new RealFSProvider(settings.uploadsDir),
            ),
            [APP_SKILLS_VM_DIR]: new ReadonlyProvider(
              new RealFSProvider(settings.appSkillsDir),
            ),
          },
        },
        sessionLabel: "ai-assistant",
        httpHooks,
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
      await releaseIngress();
      await releaseSsh();
      await vm.checkpoint(path);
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
