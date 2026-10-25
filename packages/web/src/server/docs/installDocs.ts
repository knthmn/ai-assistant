import { normalize, sep } from "node:path";

import { BUNDLED_DOCS } from "@/server/docs/bundledDocs";
import { docValues } from "@/server/docs/docValues";
import { renderDoc } from "@/server/docs/render";
import { installOnce, replaceFolderContents } from "@/server/installFolder";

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
    return {
      path: normalized,
      text: renderDoc(relative, text, values).text,
      mode: 0o600,
    };
  });
  replaceFolderContents(target, rendered);
}

export function installBundledDocsOnce(target: string): void {
  installOnce(target, () => {
    installDocs(target, BUNDLED_DOCS, docValues);
  });
}
