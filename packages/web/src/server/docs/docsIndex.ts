import { posix } from "node:path";

import { BUNDLED_DOCS } from "@/server/docs/bundledDocs";
import { docValues } from "@/server/docs/docValues";
import { renderDoc } from "@/server/docs/render";

export type DocsIndexEntry = {
  path: string;
  title: string;
  description: string;
};

export function docsIndex(
  pages: Readonly<Record<string, string>> = BUNDLED_DOCS,
  values: Readonly<Record<string, string>> = docValues,
): DocsIndexEntry[] {
  return Object.entries(pages)
    .map(([path, text]) => {
      const { title, description, order } = renderDoc(path, text, values);
      const folder = posix.dirname(path);
      return { path, title, description, order, folder };
    })
    .sort(
      (a, b) =>
        Number(a.folder !== ".") - Number(b.folder !== ".") ||
        a.folder.localeCompare(b.folder) ||
        (a.order ?? Number.MAX_SAFE_INTEGER) -
          (b.order ?? Number.MAX_SAFE_INTEGER) ||
        a.path.localeCompare(b.path),
    )
    .map(({ path, title, description }) => ({ path, title, description }));
}
