import { randomBytes } from "node:crypto";

import { err, ok, type Result } from "neverthrow";

import {
  SECRET_PLACEHOLDER_PREFIX,
  type SecretMode,
} from "../../definitions/secret.defn.ts";

export type ActiveSecret = {
  readonly key: string;
  readonly mode: SecretMode;
  readonly hosts: readonly string[];
  readonly placeholder: string;
  readonly value: string | undefined;
};

export type SecretResolveError = {
  type: "SECRET_UNKNOWN" | "SECRET_UNSET";
  data: { key: string };
};

const PLACEHOLDER_BYTES = 16;
export const SECRET_PLACEHOLDER_PATTERN = new RegExp(
  `${SECRET_PLACEHOLDER_PREFIX}[0-9a-f]{${String(PLACEHOLDER_BYTES * 2)}}`,
  "g",
);

export function newSecretPlaceholder(): string {
  return `${SECRET_PLACEHOLDER_PREFIX}${randomBytes(PLACEHOLDER_BYTES).toString("hex")}`;
}

export class SecretRuntime {
  #secrets: ReadonlyMap<string, ActiveSecret> = new Map();
  readonly #redactions = new Map<string, string>();
  #revision = 0;
  readonly #listeners = new Set<() => void>();

  public get revision(): number {
    return this.#revision;
  }

  public publish(secrets: readonly ActiveSecret[]): void {
    this.#secrets = new Map(secrets.map((secret) => [secret.key, secret]));
    for (const secret of secrets) {
      if (secret.value !== undefined) {
        this.#redactions.set(secret.value, secret.key);
      }
    }
    this.#revision++;
    for (const listener of this.#listeners) {
      listener();
    }
  }

  public list(): readonly ActiveSecret[] {
    return [...this.#secrets.values()];
  }

  public redactions(): ReadonlyMap<string, string> {
    return this.#redactions;
  }

  public onChange(listener: () => void): () => void {
    this.#listeners.add(listener);
    return () => {
      this.#listeners.delete(listener);
    };
  }

  public resolve(
    bindings: Readonly<Record<string, string>>,
  ): Result<Record<string, string>, SecretResolveError> {
    const env: Record<string, string> = {};
    for (const [variable, key] of Object.entries(bindings)) {
      const secret = this.#secrets.get(key);
      if (secret === undefined) {
        return err({ type: "SECRET_UNKNOWN", data: { key } });
      }
      if (secret.value === undefined) {
        return err({ type: "SECRET_UNSET", data: { key } });
      }
      env[variable] =
        secret.mode === "inject" ? secret.placeholder : secret.value;
    }
    return ok(env);
  }
}

declare global {
  var sharedSecretRuntimes: Map<string, SecretRuntime> | undefined;
}

export function getSharedSecretRuntime(root: string): SecretRuntime {
  globalThis.sharedSecretRuntimes ??= new Map();
  let runtime = globalThis.sharedSecretRuntimes.get(root);
  if (runtime === undefined) {
    runtime = new SecretRuntime();
    globalThis.sharedSecretRuntimes.set(root, runtime);
  }
  return runtime;
}
