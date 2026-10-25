import {
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  rm,
  stat,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vite-plus/test";

import { installBundledDocsOnce, installDocs } from "@/server/docs/installDocs";

describe("installDocs", () => {
  let target: string;

  beforeEach(async () => {
    target = await mkdtemp(join(tmpdir(), "ai-assistant-docs-"));
  });

  afterEach(async () => {
    await rm(target, { recursive: true, force: true });
  });

  it("renders pages and removes old files", async () => {
    await mkdir(join(target, "old"), { recursive: true });
    await writeFile(join(target, "old", "page.md"), "old");

    installDocs(
      target,
      {
        "features/timers.md":
          "---\ntitle: Timers\ndescription: D\n---\nAt most {{timers.max}}.\n",
      },
      { "timers.max": "100" },
    );

    expect(await readdir(target)).toEqual(["features"]);
    expect(
      await readFile(join(target, "features", "timers.md"), "utf8"),
    ).toContain("At most 100.");
    expect(
      (await stat(join(target, "features", "timers.md"))).mode & 0o777,
    ).toBe(0o600);
  });

  it("keeps the installed docs when a page does not render", async () => {
    await writeFile(join(target, "index.md"), "installed");

    expect(() => {
      installDocs(target, { "index.md": "{{unknown}}" }, {});
    }).toThrow("unknown placeholder");
    expect(await readFile(join(target, "index.md"), "utf8")).toBe("installed");
  });

  it("refuses paths outside the docs folder", () => {
    expect(() => {
      installDocs(target, { "../escape.md": "x" }, {});
    }).toThrow("outside the docs folder");
  });

  it("installs the bundled docs once per folder in a process", async () => {
    installBundledDocsOnce(target);
    await writeFile(join(target, "index.md"), "being read");

    installBundledDocsOnce(target);

    expect(await readFile(join(target, "index.md"), "utf8")).toBe("being read");
  });
});
