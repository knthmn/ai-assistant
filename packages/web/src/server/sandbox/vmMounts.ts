import type { SandboxVmSettings } from "./driver.ts";
import {
  AGENT_SKILLS_VM_DIR,
  APP_BIN_VM_DIR,
  BROWSER_VM_DIR,
  DOCS_VM_DIR,
  MOUNTS_VM_DIR,
  UPLOADS_VM_DIR,
  WORKSPACE_VM_DIR,
} from "./vmPaths.ts";

type VmMount = { hostDir: string; readOnly: boolean };

export function vmMounts(
  settings: SandboxVmSettings,
): Readonly<Record<string, VmMount>> {
  return {
    [WORKSPACE_VM_DIR]: { hostDir: settings.workspaceDir, readOnly: false },
    [MOUNTS_VM_DIR]: { hostDir: settings.mountsDir, readOnly: false },
    [AGENT_SKILLS_VM_DIR]: { hostDir: settings.skillsDir, readOnly: false },
    [BROWSER_VM_DIR]: { hostDir: settings.browserDir, readOnly: false },
    [UPLOADS_VM_DIR]: { hostDir: settings.uploadsDir, readOnly: true },
    [DOCS_VM_DIR]: { hostDir: settings.docsDir, readOnly: true },
    [APP_BIN_VM_DIR]: { hostDir: settings.appBinDir, readOnly: true },
  };
}
