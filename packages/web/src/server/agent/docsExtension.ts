import { defineExtension, section } from "@earendil-works/pi-durable";

import type { DocsIndexEntry } from "@/server/docs/docsIndex";
import { DOCS_VM_DIR } from "@/server/sandbox/vmPaths";

export function createDocsExtension(deps: {
  pages: readonly DocsIndexEntry[];
}) {
  const text = [
    `The docs in ${DOCS_VM_DIR} describe the app and its features for people. They call you "the assistant" and call the reader, the user, "you". When you use a feature that you have not used before, or when you are not sure how a feature works or what its limits are, read its page with read. The pages also explain the security of each feature.`,
    ...deps.pages.map(
      (page) =>
        `- ${page.title} (${DOCS_VM_DIR}/${page.path}): ${page.description}`,
    ),
  ].join("\n");
  return defineExtension({
    name: "docs",
    sections: [section("docs", () => text)],
  });
}
