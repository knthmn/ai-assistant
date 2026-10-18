import { randomUUID } from "node:crypto";
import { readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import { setTimeout as sleep } from "node:timers/promises";

import type {
  AuthOperationOptions,
  Credential,
  CredentialInfo,
  CredentialStore,
} from "@earendil-works/pi-ai";

type CredentialFile = Record<string, Credential>;

const LOCK_RETRY_MS = 50;
const LOCK_TIMEOUT_MS = 10_000;
const LOCK_STALE_MS = 30_000;

export class FileCredentialStore implements CredentialStore {
  readonly #file: string;
  #queue: Promise<unknown> = Promise.resolve();

  constructor(file: string) {
    this.#file = file;
  }

  async read(
    providerId: string,
    options?: AuthOperationOptions,
  ): Promise<Credential | undefined> {
    options?.signal?.throwIfAborted();
    return (await this.#load())[providerId];
  }

  async list(
    options?: AuthOperationOptions,
  ): Promise<readonly CredentialInfo[]> {
    options?.signal?.throwIfAborted();
    return Object.entries(await this.#load()).map(
      ([providerId, credential]) => ({
        providerId,
        type: credential.type,
      }),
    );
  }

  modify(
    providerId: string,
    fn: (current: Credential | undefined) => Promise<Credential | undefined>,
    options?: AuthOperationOptions,
  ): Promise<Credential | undefined> {
    return this.#serialize(options?.signal, async () => {
      const credentials = await this.#load();
      const next = await fn(credentials[providerId]);
      if (next === undefined) {
        return credentials[providerId];
      }
      credentials[providerId] = next;
      await this.#save(credentials);
      return next;
    });
  }

  delete(providerId: string, options?: AuthOperationOptions): Promise<void> {
    return this.#serialize(options?.signal, async () => {
      const credentials = await this.#load();
      if (!(providerId in credentials)) {
        return;
      }
      const { [providerId]: _removed, ...rest } = credentials;
      await this.#save(rest);
    });
  }

  #serialize<T>(
    signal: AbortSignal | undefined,
    task: () => Promise<T>,
  ): Promise<T> {
    const locked = () => this.#withFileLock(signal, task);
    const result = this.#queue.then(locked, locked);
    this.#queue = result.catch(() => undefined);
    return result;
  }

  async #withFileLock<T>(
    signal: AbortSignal | undefined,
    task: () => Promise<T>,
  ): Promise<T> {
    const lock = `${this.#file}.lock`;
    const deadline = Date.now() + LOCK_TIMEOUT_MS;

    for (;;) {
      signal?.throwIfAborted();
      try {
        await writeFile(lock, String(process.pid), { flag: "wx", mode: 0o600 });
        break;
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "EEXIST") {
          throw error;
        }
      }

      const age = await stat(lock).then(
        (info) => Date.now() - info.mtimeMs,
        () => 0,
      );
      if (age > LOCK_STALE_MS) {
        await rm(lock, { force: true });
        continue;
      }
      if (Date.now() > deadline) {
        throw new Error(`Timed out waiting for the lock ${lock}`);
      }
      await sleep(LOCK_RETRY_MS, undefined, signal ? { signal } : {});
    }

    try {
      return await task();
    } finally {
      await rm(lock, { force: true });
    }
  }

  async #load(): Promise<CredentialFile> {
    let text: string;
    try {
      text = await readFile(this.#file, "utf8");
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") {
        return {};
      }
      throw error;
    }

    const value: unknown = JSON.parse(text);
    if (typeof value !== "object" || value === null || Array.isArray(value)) {
      throw new Error(`Credential file ${this.#file} is not a JSON object`);
    }
    return value as CredentialFile;
  }

  async #save(credentials: CredentialFile): Promise<void> {
    const temporary = `${this.#file}.${randomUUID()}.tmp`;
    try {
      await writeFile(temporary, `${JSON.stringify(credentials, null, 2)}\n`, {
        mode: 0o600,
        flag: "wx",
      });
      await rename(temporary, this.#file);
    } catch (error) {
      await rm(temporary, { force: true });
      throw error;
    }
  }
}
