import { readFile, readdir, stat, unlink, writeFile } from "node:fs/promises";

import { afterEach, describe, expect, it } from "vite-plus/test";

import { WebSettingsService } from "@/server/services/WebSettingsService";
import { useTestDependencies } from "@/server/testUtils";

describe("WebSettingsService", () => {
  const { getContainer } = useTestDependencies();

  afterEach(async () => {
    await unlink(getContainer().cradle.paths.webSettingsFile).catch(
      () => undefined,
    );
  });

  it("uses keyless Exa by default", () => {
    const { webSettings } = getContainer().cradle;

    expect(webSettings.get()._unsafeUnwrap()).toEqual({
      provider: "exa",
      configured: { exa: false, brave: false },
    });
    expect(webSettings.getCredentials()._unsafeUnwrap()).toEqual({
      provider: "exa",
    });
  });

  it("persists settings atomically with private permissions", async () => {
    const { paths, webSettings } = getContainer().cradle;

    expect(
      webSettings
        .update({ provider: "exa", apiKey: "exa-secret" })
        ._unsafeUnwrap(),
    ).toEqual({
      provider: "exa",
      configured: { exa: true, brave: false },
    });

    expect((await stat(paths.webSettingsFile)).mode & 0o777).toBe(0o600);
    expect(JSON.parse(await readFile(paths.webSettingsFile, "utf8"))).toEqual({
      provider: "exa",
      apiKeys: { exa: "exa-secret" },
    });
    expect(
      (await readdir(paths.config)).filter((name) => name.endsWith(".tmp")),
    ).toEqual([]);
  });

  it("keeps provider keys while switching and replaces only the selected key", () => {
    const { webSettings } = getContainer().cradle;

    webSettings
      .update({ provider: "exa", apiKey: "exa-secret" })
      ._unsafeUnwrap();
    webSettings
      .update({ provider: "brave", apiKey: "brave-old" })
      ._unsafeUnwrap();
    webSettings
      .update({ provider: "brave", apiKey: "brave-new" })
      ._unsafeUnwrap();

    expect(webSettings.get()._unsafeUnwrap()).toEqual({
      provider: "brave",
      configured: { exa: true, brave: true },
    });
    expect(webSettings.getCredentials()._unsafeUnwrap()).toEqual({
      provider: "brave",
      apiKey: "brave-new",
    });

    webSettings.update({ provider: "exa" })._unsafeUnwrap();
    expect(webSettings.getCredentials()._unsafeUnwrap()).toEqual({
      provider: "exa",
      apiKey: "exa-secret",
    });
  });

  it("treats a blank service input as keep and removes a key explicitly", () => {
    const { webSettings } = getContainer().cradle;
    webSettings
      .update({ provider: "exa", apiKey: "exa-secret" })
      ._unsafeUnwrap();

    webSettings.update({ provider: "exa", apiKey: "   " })._unsafeUnwrap();
    expect(webSettings.getCredentials()._unsafeUnwrap()).toEqual({
      provider: "exa",
      apiKey: "exa-secret",
    });

    expect(
      webSettings.update({ provider: "exa", removeKey: true })._unsafeUnwrap(),
    ).toEqual({
      provider: "exa",
      configured: { exa: false, brave: false },
    });
  });

  it("reads current settings for each operation and across service instances", () => {
    const { cradle } = getContainer();
    const second = new WebSettingsService(cradle);

    cradle.webSettings
      .update({ provider: "brave", apiKey: "brave-secret" })
      ._unsafeUnwrap();

    expect(second.getCredentials()._unsafeUnwrap()).toEqual({
      provider: "brave",
      apiKey: "brave-secret",
    });
  });

  it("returns a safe error for malformed stored settings", async () => {
    const { paths, webSettings } = getContainer().cradle;
    await writeFile(
      paths.webSettingsFile,
      '{"provider":"exa","apiKeys":{"exa":7}}',
    );

    expect(webSettings.get()._unsafeUnwrapErr()).toEqual({
      type: "WEB_SETTINGS_UNAVAILABLE",
    });
    expect(webSettings.getCredentials()._unsafeUnwrapErr()).toEqual({
      type: "WEB_SETTINGS_UNAVAILABLE",
    });
  });
});
