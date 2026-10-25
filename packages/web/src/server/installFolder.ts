import {
  chmodSync,
  mkdirSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";

declare global {
  var installedFolders: Set<string> | undefined;
}

type FolderFile = { path: string; text: string; mode: number };

export function replaceFolderContents(
  target: string,
  files: readonly FolderFile[],
): void {
  mkdirSync(target, { recursive: true, mode: 0o700 });
  for (const entry of readdirSync(target)) {
    rmSync(join(target, entry), { recursive: true, force: true });
  }
  for (const { path, text, mode } of files) {
    const destination = join(target, path);
    mkdirSync(dirname(destination), { recursive: true, mode: 0o700 });
    writeFileSync(destination, text, { mode });
    chmodSync(destination, mode);
  }
}

export function installOnce(target: string, install: () => void): void {
  globalThis.installedFolders ??= new Set();
  if (globalThis.installedFolders.has(target)) return;
  install();
  globalThis.installedFolders.add(target);
}
