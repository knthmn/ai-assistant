import { describe, expect, it } from "vite-plus/test";

import type { SandboxVmSettings } from "@/server/sandbox/driver";
import { vmMounts } from "@/server/sandbox/vmMounts";

const settings: SandboxVmSettings = {
  memory: "2G",
  cpus: 2,
  diskSize: "16G",
  accel: undefined,
  workspaceDir: "/data/persist/workspace",
  mountsDir: "/data/mounts",
  skillsDir: "/data/persist/skills",
  browserDir: "/data/persist/browser",
  uploadsDir: "/data/persist/uploads",
  docsDir: "/data/local/docs",
  appBinDir: "/data/local/bin",
};

describe("vmMounts", () => {
  it("mounts the agent's folders writable and the app's files read-only", () => {
    expect(vmMounts(settings)).toEqual({
      "/workspace": { hostDir: "/data/persist/workspace", readOnly: false },
      "/mounts": { hostDir: "/data/mounts", readOnly: false },
      "/app/skills": { hostDir: "/data/persist/skills", readOnly: false },
      "/app/browser": { hostDir: "/data/persist/browser", readOnly: false },
      "/app/uploads": { hostDir: "/data/persist/uploads", readOnly: true },
      "/app/docs": { hostDir: "/data/local/docs", readOnly: true },
      "/app/bin": { hostDir: "/data/local/bin", readOnly: true },
    });
  });
});
