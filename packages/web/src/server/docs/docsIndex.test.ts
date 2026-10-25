import { describe, expect, it } from "vite-plus/test";

import { docsIndex } from "@/server/docs/docsIndex";

const page = (title: string, order?: number) =>
  `---\ntitle: ${title}\ndescription: About ${title}.${order === undefined ? "" : `\norder: ${String(order)}`}\n---\n`;

describe("docsIndex", () => {
  it("lists top-level pages first, then each folder by order", () => {
    expect(
      docsIndex(
        {
          "setup/install.md": page("Install", 1),
          "features/timers.md": page("Timers", 2),
          "features/chat.md": page("Chat", 1),
          "features/extra.md": page("Extra"),
          "security.md": page("Security", 2),
          "index.md": page("Home", 0),
        },
        {},
      ),
    ).toEqual([
      { path: "index.md", title: "Home", description: "About Home." },
      {
        path: "security.md",
        title: "Security",
        description: "About Security.",
      },
      { path: "features/chat.md", title: "Chat", description: "About Chat." },
      {
        path: "features/timers.md",
        title: "Timers",
        description: "About Timers.",
      },
      {
        path: "features/extra.md",
        title: "Extra",
        description: "About Extra.",
      },
      {
        path: "setup/install.md",
        title: "Install",
        description: "About Install.",
      },
    ]);
  });
});
