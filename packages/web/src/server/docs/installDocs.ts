import { mkdirSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, normalize, sep } from "node:path";

import { BUNDLED_DOCS } from "@/server/docs/bundledDocs";
import { docValues } from "@/server/docs/docValues";
import { renderDoc } from "@/server/docs/render";

declare global {
  var installedDocs: Set<string> | undefined;
}

export function installDocs(
  target: string,
  pages: Readonly<Record<string, string>>,
  values: Readonly<Record<string, string>>,
): void {
  const rendered = Object.entries(pages).map(([relative, text]) => {
    const normalized = normalize(relative);
    if (normalized.startsWith("..") || normalized.startsWith(sep)) {
      throw new Error(`Doc file ${relative} is outside the docs folder`);
    }
    return { path: normalized, text: renderDoc(relative, text, values).text };
  });
  mkdirSync(target, { recursive: true });
  for (const entry of readdirSync(target)) {
    rmSync(join(target, entry), { recursive: true, force: true });
  }
  for (const { path, text } of rendered) {
    const destination = join(target, path);
    mkdirSync(dirname(destination), { recursive: true, mode: 0o700 });
    writeFileSync(destination, text, { mode: 0o600 });
  }
}

export function installBundledDocsOnce(target: string): void {
  globalThis.installedDocs ??= new Set();
  if (globalThis.installedDocs.has(target)) return;
  installDocs(target, BUNDLED_DOCS, docValues);
  globalThis.installedDocs.add(target);
}
