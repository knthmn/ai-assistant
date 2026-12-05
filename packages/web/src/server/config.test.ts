import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vite-plus/test";

import { loadConfig } from "@/server/config";
import { ensureDataDirectories, getPaths, type Paths } from "@/server/paths";

describe("loadConfig", () => {
  let paths: Paths;

  beforeEach(async () => {
    paths = getPaths(await mkdtemp(join(tmpdir(), "ai-assistant-config-")));
    ensureDataDirectories(paths);
  });

  afterEach(async () => {
    await rm(paths.root, { recursive: true, force: true });
  });

  const defaults = {
    sandbox: {
      memory: "2G",
      cpus: 2,
      diskSize: "16G",
      idleStopSeconds: 900,
      maxKeepAwakeMinutes: 1440,
      allowSoftwareEmulation: false,
      allowedInternalHosts: [],
    },
    nativeApps: { android: [] },
    linkPreviews: { enabled: true },
  };

  it("writes the defaults when the file is missing", async () => {
    expect(loadConfig(paths)).toEqual(defaults);
    expect(JSON.parse(await readFile(paths.configFile, "utf8"))).toEqual(
      defaults,
    );
  });

  it("reads an existing file and fills in the defaults", async () => {
    await writeFile(
      paths.configFile,
      JSON.stringify({ sandbox: { idleStopSeconds: 300 } }),
    );

    expect(loadConfig(paths)).toEqual({
      sandbox: { ...defaults.sandbox, idleStopSeconds: 300 },
      nativeApps: defaults.nativeApps,
      linkPreviews: defaults.linkPreviews,
    });
  });

  it("reads native Android apps and rejects a bad fingerprint", async () => {
    const app = {
      packageName: "app.example.assistant",
      sha256CertFingerprints: [Array(32).fill("AB").join(":")],
    };
    await writeFile(
      paths.configFile,
      JSON.stringify({ nativeApps: { android: [app] } }),
    );
    expect(loadConfig(paths).nativeApps).toEqual({ android: [app] });

    await writeFile(
      paths.configFile,
      JSON.stringify({
        nativeApps: {
          android: [{ ...app, sha256CertFingerprints: ["ab:cd"] }],
        },
      }),
    );
    expect(() => loadConfig(paths)).toThrow("sha256CertFingerprints");
  });

  it("normalizes allowed internal hosts and rejects addresses and local names", async () => {
    await writeFile(
      paths.configFile,
      JSON.stringify({
        sandbox: { allowedInternalHosts: ["Vault.Example.com."] },
      }),
    );
    expect(loadConfig(paths).sandbox.allowedInternalHosts).toEqual([
      "vault.example.com",
    ]);

    for (const host of ["10.0.0.5", "nas", "nas.local", "*.example.com"]) {
      await writeFile(
        paths.configFile,
        JSON.stringify({ sandbox: { allowedInternalHosts: [host] } }),
      );
      expect(() => loadConfig(paths)).toThrow("allowedInternalHosts");
    }
  });

  it("rejects unknown sandbox keys", async () => {
    await writeFile(
      paths.configFile,
      JSON.stringify({ sandbox: { unknownKey: true } }),
    );

    expect(() => loadConfig(paths)).toThrow("unknownKey");
  });

  it("rejects invalid JSON with the file path", async () => {
    await writeFile(paths.configFile, "{");

    expect(() => loadConfig(paths)).toThrow(paths.configFile);
  });

  it("rejects unknown keys with the file path", async () => {
    await writeFile(paths.configFile, JSON.stringify({ unknownKey: true }));

    expect(() => loadConfig(paths)).toThrow(paths.configFile);
    expect(() => loadConfig(paths)).toThrow("unknownKey");
  });
});
