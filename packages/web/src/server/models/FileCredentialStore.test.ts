import {
  mkdtemp,
  readdir,
  rm,
  stat,
  utimes,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type { Credential } from "@earendil-works/pi-ai";
import { afterEach, beforeEach, describe, expect, it } from "vite-plus/test";

import { FileCredentialStore } from "@/server/models/FileCredentialStore";

const credential: Credential = { type: "api_key", key: "secret" };

describe("FileCredentialStore", () => {
  let directory: string;
  let file: string;

  beforeEach(async () => {
    directory = await mkdtemp(join(tmpdir(), "ai-assistant-credentials-"));
    file = join(directory, "auth.json");
  });

  afterEach(async () => {
    await rm(directory, { recursive: true, force: true });
  });

  it("reads nothing when the file is missing", async () => {
    const store = new FileCredentialStore(file);

    expect(await store.read("anthropic")).toBeUndefined();
    expect(await store.list()).toEqual([]);
  });

  it("stores a credential that only the owner can read", async () => {
    const store = new FileCredentialStore(file);

    await store.modify("anthropic", () => Promise.resolve(credential));

    expect(await new FileCredentialStore(file).read("anthropic")).toEqual(
      credential,
    );
    expect(await store.list()).toEqual([
      { providerId: "anthropic", type: "api_key" },
    ]);
    expect((await stat(file)).mode & 0o777).toBe(0o600);
    expect(await readdir(directory)).toEqual(["auth.json"]);
  });

  it("keeps the credential when modify returns undefined", async () => {
    const store = new FileCredentialStore(file);
    await store.modify("anthropic", () => Promise.resolve(credential));

    const result = await store.modify("anthropic", () =>
      Promise.resolve(undefined),
    );

    expect(result).toEqual(credential);
    expect(await store.read("anthropic")).toEqual(credential);
  });

  it("applies concurrent modifications one after the other", async () => {
    const store = new FileCredentialStore(file);

    await Promise.all(
      ["a", "b", "c"].map((key) =>
        store.modify("anthropic", (current) =>
          Promise.resolve({
            type: "api_key",
            key: `${current?.type === "api_key" ? current.key : ""}${key}`,
          }),
        ),
      ),
    );

    expect(await store.read("anthropic")).toEqual({
      type: "api_key",
      key: "abc",
    });
  });

  it("continues after a failed modification", async () => {
    const store = new FileCredentialStore(file);

    await expect(
      store.modify("anthropic", () => Promise.reject(new Error("failed"))),
    ).rejects.toThrow("failed");
    await store.modify("anthropic", () => Promise.resolve(credential));

    expect(await store.read("anthropic")).toEqual(credential);
  });

  it("deletes a credential", async () => {
    const store = new FileCredentialStore(file);
    await store.modify("anthropic", () => Promise.resolve(credential));
    await store.modify("openai", () => Promise.resolve(credential));

    await store.delete("anthropic");

    expect(await store.read("anthropic")).toBeUndefined();
    expect(await store.read("openai")).toEqual(credential);
  });

  it("rejects a file that is not a JSON object", async () => {
    await writeFile(file, "[]");

    await expect(
      new FileCredentialStore(file).read("anthropic"),
    ).rejects.toThrow(file);
  });

  it("waits for a lock that another process holds", async () => {
    const store = new FileCredentialStore(file);
    await writeFile(`${file}.lock`, "other");
    setTimeout(() => {
      void rm(`${file}.lock`);
    }, 200);

    const started = Date.now();
    await store.modify("anthropic", () => Promise.resolve(credential));

    expect(Date.now() - started).toBeGreaterThanOrEqual(150);
    expect(await store.read("anthropic")).toEqual(credential);
  });

  it("takes over a stale lock", async () => {
    const store = new FileCredentialStore(file);
    await writeFile(`${file}.lock`, "crashed");
    const old = new Date(Date.now() - 60_000);
    await utimes(`${file}.lock`, old, old);

    await store.modify("anthropic", () => Promise.resolve(credential));

    expect(await store.read("anthropic")).toEqual(credential);
    expect(await readdir(directory)).toEqual(["auth.json"]);
  });

  it("removes the lock after a failed modification", async () => {
    const store = new FileCredentialStore(file);

    await expect(
      store.modify("anthropic", () => Promise.reject(new Error("failed"))),
    ).rejects.toThrow("failed");

    expect(await readdir(directory)).toEqual([]);
  });

  it("stops waiting for the lock when aborted", async () => {
    const store = new FileCredentialStore(file);
    await writeFile(`${file}.lock`, "other");

    await expect(
      store.modify("anthropic", () => Promise.resolve(credential), {
        signal: AbortSignal.timeout(100),
      }),
    ).rejects.toThrow();
    expect(await store.read("anthropic")).toBeUndefined();
  });
});
