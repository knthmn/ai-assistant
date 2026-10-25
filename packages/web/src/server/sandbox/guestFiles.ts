import { basename } from "node:path";

import { installOnce, replaceFolderContents } from "@/server/installFolder";

const bundled = import.meta.glob<string>("../../../sandbox/app/bin/*", {
  query: "?raw",
  import: "default",
  eager: true,
});

export const GUEST_FILES: Readonly<Record<string, string>> = Object.fromEntries(
  Object.entries(bundled).map(([path, text]) => [basename(path), text]),
);

export function isGuestCommand(text: string): boolean {
  return text.startsWith("#!");
}

export function installGuestFiles(
  target: string,
  files: Readonly<Record<string, string>>,
): void {
  replaceFolderContents(
    target,
    Object.entries(files).map(([path, text]) => ({
      path,
      text,
      mode: isGuestCommand(text) ? 0o755 : 0o644,
    })),
  );
}

export function installBundledGuestFilesOnce(target: string): void {
  installOnce(target, () => {
    installGuestFiles(target, GUEST_FILES);
  });
}
