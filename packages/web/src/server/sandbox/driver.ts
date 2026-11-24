export type SandboxBootSource =
  | { kind: "image"; imageDir: string }
  | { kind: "checkpoint"; path: string; imageDir: string };

export type SandboxVmSettings = {
  memory: string;
  cpus: number;
  diskSize: string;
  accel: string | undefined;
  workspaceDir: string;
  mountsDir: string;
  skillsDir: string;
  browserDir: string;
  uploadsDir: string;
  docsDir: string;
  appBinDir: string;
};

export type ExecResult = { exitCode: number; stdout: string; stderr: string };

export type SshEndpoint = {
  host: string;
  port: number;
  user: string;
  identityFile: string;
};

export type IngressEndpoint = { host: string; port: number };

export interface SandboxVm {
  exec(command: readonly string[]): Promise<ExecResult>;
  writeFile(path: string, data: Uint8Array): Promise<void>;
  enableSsh(): Promise<SshEndpoint>;
  enableIngress(guestPort: number): Promise<IngressEndpoint>;
  checkpoint(path: string): Promise<void>;
  kill(): void;
  salvage(path: string): Promise<void>;
  moveDisk(path: string): boolean;
  close(): Promise<void>;
}

export interface SandboxDriver {
  checkpointImage(path: string): Promise<string>;
  boot(
    source: SandboxBootSource,
    settings: SandboxVmSettings,
  ): Promise<SandboxVm>;
}

export type Accelerator =
  | { available: true; accel: string }
  | { available: false; reason: string };
