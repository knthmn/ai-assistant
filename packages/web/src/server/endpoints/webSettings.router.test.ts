import { call } from "@orpc/server";
import { err, ok } from "neverthrow";
import { pino } from "pino";
import { afterEach, describe, expect, it } from "vite-plus/test";

import type { Cradle } from "@/server/cradle";
import { webSettingsRouter } from "@/server/endpoints/webSettings.router";
import { useTestDependencies } from "@/server/testUtils";

describe("webSettingsRouter", () => {
  const { getContainer, signedInHeaders } = useTestDependencies();

  afterEach(() => {
    const { webSettings } = getContainer().cradle;
    const brave = webSettings.update({ provider: "brave", removeKey: true });
    const exa = webSettings.update({ provider: "exa", removeKey: true });
    if (brave.isErr() || exa.isErr()) {
      throw new Error("could not reset web settings");
    }
  });

  function context(cradle: Cradle = getContainer().cradle) {
    return { context: { headers: signedInHeaders(), cradle } };
  }

  it("gets and updates settings without returning keys", async () => {
    await expect(
      call(
        webSettingsRouter.update,
        { provider: "brave", apiKey: "brave-secret" },
        context(),
      ),
    ).resolves.toEqual({
      provider: "brave",
      configured: { exa: false, brave: true },
    });

    const settings = await call(webSettingsRouter.get, undefined, context());

    expect(settings).toEqual({
      provider: "brave",
      configured: { exa: false, brave: true },
    });
    expect(JSON.stringify(settings)).not.toContain("brave-secret");
  });

  it("strips undeclared service fields from output", async () => {
    const cradle = {
      ...getContainer().cradle,
      webSettings: {
        get: () =>
          ok({
            provider: "exa" as const,
            configured: { exa: true, brave: false },
            apiKey: "must-not-leak",
          }),
      },
    } as unknown as Cradle;

    const settings = await call(
      webSettingsRouter.get,
      undefined,
      context(cradle),
    );

    expect(settings).toEqual({
      provider: "exa",
      configured: { exa: true, brave: false },
    });
    expect(JSON.stringify(settings)).not.toContain("must-not-leak");
  });

  it("returns a generic error when settings cannot be read", async () => {
    const cradle = {
      ...getContainer().cradle,
      webSettings: {
        get: () => err({ type: "WEB_SETTINGS_UNAVAILABLE" as const }),
      },
    } as unknown as Cradle;

    await expect(
      call(webSettingsRouter.get, undefined, context(cradle)),
    ).rejects.toMatchObject({
      code: "WEB_SETTINGS_UNAVAILABLE",
      message: "Web search settings are unavailable",
      status: 500,
    });
  });

  it("rejects signed-out access", async () => {
    await expect(
      call(webSettingsRouter.get, undefined, {
        context: { headers: new Headers(), cradle: getContainer().cradle },
      }),
    ).rejects.toMatchObject({ code: "UNAUTHORIZED", status: 401 });
  });

  it("does not log a rejected key", async () => {
    const lines: string[] = [];
    const logger = pino(
      { level: "debug" },
      { write: (line: string) => lines.push(line) },
    );
    const cradle = { ...getContainer().cradle, logger };
    const secret = "rejected-super-secret";

    await expect(
      call(
        webSettingsRouter.update,
        { provider: "exa", apiKey: secret, removeKey: true },
        context(cradle),
      ),
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });

    expect(lines.join("\n")).not.toContain(secret);
  });
});
