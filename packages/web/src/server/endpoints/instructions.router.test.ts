import { mkdir, rm } from "node:fs/promises";

import { call } from "@orpc/server";
import { afterEach, describe, expect, it } from "vite-plus/test";

import { INSTRUCTIONS_MAX_LENGTH } from "@/definitions/instructions.defn";
import { instructionsRouter } from "@/server/endpoints/instructions.router";
import { useTestDependencies } from "@/server/testUtils";

describe("instructionsRouter", () => {
  const { getContainer, signedInHeaders } = useTestDependencies();

  afterEach(async () => {
    await rm(getContainer().cradle.paths.instructionsFile, {
      recursive: true,
      force: true,
    });
  });

  function context() {
    return {
      context: { headers: signedInHeaders(), cradle: getContainer().cradle },
    };
  }

  it("gets and sets the instructions", async () => {
    await expect(
      call(instructionsRouter.set, { text: " Be brief. " }, context()),
    ).resolves.toEqual({ text: "Be brief." });
    await expect(
      call(instructionsRouter.get, undefined, context()),
    ).resolves.toEqual({ text: "Be brief." });
  });

  it("limits the length after trimming", async () => {
    const longest = "x".repeat(INSTRUCTIONS_MAX_LENGTH);
    await expect(
      call(instructionsRouter.set, { text: ` ${longest} ` }, context()),
    ).resolves.toEqual({ text: longest });
    await expect(
      call(instructionsRouter.set, { text: `${longest}x` }, context()),
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });
  });

  it("maps an unreadable file to an error", async () => {
    await mkdir(getContainer().cradle.paths.instructionsFile, {
      recursive: true,
    });
    await expect(
      call(instructionsRouter.get, undefined, context()),
    ).rejects.toMatchObject({ code: "INSTRUCTIONS_UNAVAILABLE", status: 500 });
  });

  it("rejects signed-out access", async () => {
    await expect(
      call(instructionsRouter.get, undefined, {
        context: { headers: new Headers(), cradle: getContainer().cradle },
      }),
    ).rejects.toMatchObject({ code: "UNAUTHORIZED", status: 401 });
  });
});
