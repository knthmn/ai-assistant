import { mkdir, readFile, readdir, rm, stat } from "node:fs/promises";

import { afterEach, describe, expect, it } from "vite-plus/test";

import { useTestDependencies } from "@/server/testUtils";

describe("InstructionsService", () => {
  const { getContainer } = useTestDependencies();

  afterEach(async () => {
    await rm(getContainer().cradle.paths.instructionsFile, {
      recursive: true,
      force: true,
    });
  });

  it("has no instructions by default", () => {
    expect(getContainer().cradle.instructions.get()._unsafeUnwrap()).toEqual({
      text: "",
    });
  });

  it("saves trimmed instructions atomically with private permissions", async () => {
    const { instructions, paths } = getContainer().cradle;

    expect(
      instructions
        .set("  Reply in German.\nNo status updates.  ")
        ._unsafeUnwrap(),
    ).toEqual({ text: "Reply in German.\nNo status updates." });

    expect(await readFile(paths.instructionsFile, "utf8")).toBe(
      "Reply in German.\nNo status updates.\n",
    );
    expect((await stat(paths.instructionsFile)).mode & 0o777).toBe(0o600);
    expect(
      (await readdir(paths.config)).filter((name) => name.endsWith(".tmp")),
    ).toEqual([]);
    expect(instructions.get()._unsafeUnwrap()).toEqual({
      text: "Reply in German.\nNo status updates.",
    });

    instructions.set(" ")._unsafeUnwrap();
    expect(await readFile(paths.instructionsFile, "utf8")).toBe("");
    expect(instructions.get()._unsafeUnwrap()).toEqual({ text: "" });
  });

  it("reports a file it cannot read or replace", async () => {
    const { instructions, paths } = getContainer().cradle;
    await mkdir(paths.instructionsFile, { recursive: true });

    expect(instructions.get()._unsafeUnwrapErr()).toEqual({
      type: "INSTRUCTIONS_UNAVAILABLE",
    });
    expect(instructions.set("Be brief.")._unsafeUnwrapErr()).toEqual({
      type: "INSTRUCTIONS_UNAVAILABLE",
    });
    expect(
      (await readdir(paths.config)).filter((name) => name.endsWith(".tmp")),
    ).toEqual([]);
  });
});
