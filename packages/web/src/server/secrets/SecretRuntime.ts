import { randomBytes } from "node:crypto";

import { err, ok, type Result } from "neverthrow";

import {
  type OAuthError,
  oauthErrorValue,
  oauthReconnectError,
  oauthRevealDeniedError,
} from "../../definitions/oauth.defn.ts";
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
  readonly oauth?: {
    readonly accountId: string;
    readonly allowReveal: boolean;
  };
};

export type SecretResolveError = {
  type: "SECRET_UNKNOWN" | "SECRET_UNSET";
  data: { key: string };
};

export type SecretBindError = SecretResolveError | OAuthError;

export type SecretBinding =
  | string
  | { readonly oauth: string; readonly mode: "reveal" };

export type OAuthResolver = (
  ref: string,
  reveal: boolean,
) => Promise<Result<void, OAuthError>>;

const PLACEHOLDER_BYTES = 16;
export const SECRET_PLACEHOLDER_PATTERN = new RegExp(
  `${SECRET_PLACEHOLDER_PREFIX}[0-9a-f]{${String(PLACEHOLDER_BYTES * 2)}}`,
  "g",
);

export function newSecretPlaceholder(): string {
  return `${SECRET_PLACEHOLDER_PREFIX}${randomBytes(PLACEHOLDER_BYTES).toString("hex")}`;
}

export class SecretRuntime {
  readonly #sources = new Map<string, ReadonlyMap<string, ActiveSecret>>();
  readonly #redactions = new Map<string, string>();
  #oauthResolver: OAuthResolver | undefined;
  #revision = 0;
  readonly #listeners = new Set<() => void>();

  public get revision(): number {
    return this.#revision;
  }

  public publish(
    secrets: readonly ActiveSecret[],
    source = "secrets",
    pending: ReadonlyMap<string, string> = new Map(),
  ): void {
    for (const [value, key] of pending) this.#redactions.set(value, key);
    this.#sources.set(
      source,
      new Map(secrets.map((secret) => [secret.key, secret])),
    );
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
    return [...this.#sources.values()].flatMap((secrets) => [
      ...secrets.values(),
    ]);
  }

  public rememberForRedaction(value: string, key: string): void {
    if (this.#redactions.has(value)) return;
    this.#redactions.set(value, key);
    this.#revision++;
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

  public setOAuthResolver(resolver: OAuthResolver): void {
    this.#oauthResolver = resolver;
  }

  public async prepare(
    bindings: Readonly<Record<string, SecretBinding>>,
  ): Promise<Result<Record<string, string>, SecretBindError>> {
    const env: Record<string, string> = {};
    const reveals: { ref: string; accountId: string; value: string }[] = [];
    for (const [variable, binding] of Object.entries(bindings)) {
      if (typeof binding === "string") {
        const resolved = this.#resolve(binding);
        if (resolved.isErr()) return err(resolved.error);
        env[variable] = resolved.value;
        continue;
      }
      const ensured = await this.#ensure(binding.oauth, true);
      if (ensured.isErr()) return err(ensured.error);
      const { oauth, value } = ensured.value;
      reveals.push({ ref: binding.oauth, accountId: oauth.accountId, value });
      env[variable] = value;
    }
    if (reveals.length > 0) {
      for (const [variable, binding] of Object.entries(bindings)) {
        if (typeof binding !== "string") continue;
        const current = this.#resolve(binding);
        if (current.isErr()) return err(current.error);
        env[variable] = current.value;
      }
    }
    for (const reveal of reveals) {
      const current = this.#check(reveal.ref, true);
      if (current.isErr()) return err(current.error);
      if (
        current.value.oauth.accountId !== reveal.accountId ||
        current.value.value !== reveal.value
      ) {
        return err(changed());
      }
    }
    return ok(env);
  }

  public async ensureOAuth(
    ref: string,
    reveal = false,
  ): Promise<Result<void, SecretBindError>> {
    return (await this.#ensure(ref, reveal)).map(() => undefined);
  }

  #resolve(key: string): Result<string, SecretBindError> {
    const secret = this.#find(key);
    if (secret === undefined) {
      return err({ type: "SECRET_UNKNOWN", data: { key } });
    }
    if (secret.value === undefined) {
      return err(
        secret.oauth === undefined
          ? { type: "SECRET_UNSET", data: { key } }
          : oauthReconnectError(),
      );
    }
    return ok(secret.mode === "inject" ? secret.placeholder : secret.value);
  }

  async #ensure(
    ref: string,
    reveal: boolean,
  ): Promise<Result<CheckedOAuth, SecretBindError>> {
    const initial = this.#check(ref, reveal);
    if (initial.isErr()) return initial;
    if (this.#oauthResolver === undefined) {
      return err(
        oauthErrorValue(
          "OAUTH_NOT_READY",
          "OAuth account access is not ready.",
        ),
      );
    }
    const result = await this.#oauthResolver(ref, reveal);
    if (result.isErr()) return err(result.error);
    const current = this.#check(ref, reveal);
    if (current.isErr()) return current;
    if (current.value.oauth.accountId !== initial.value.oauth.accountId) {
      return err(changed());
    }
    return current;
  }

  #check(ref: string, reveal: boolean): Result<CheckedOAuth, SecretBindError> {
    const secret = this.#find(ref);
    if (secret === undefined) {
      return err({ type: "SECRET_UNKNOWN", data: { key: ref } });
    }
    const { oauth, value } = secret;
    if (oauth === undefined) {
      return err(
        oauthErrorValue(
          "OAUTH_NOT_FOUND",
          `${ref} is not an OAuth account. Only OAuth accounts have reveal bindings.`,
        ),
      );
    }
    if (reveal && !oauth.allowReveal) {
      return err(oauthRevealDeniedError());
    }
    if (value === undefined) return err(oauthReconnectError());
    return ok({ oauth, value });
  }

  #find(key: string): ActiveSecret | undefined {
    for (const secrets of this.#sources.values()) {
      const secret = secrets.get(key);
      if (secret !== undefined) return secret;
    }
    return undefined;
  }
}

type CheckedOAuth = {
  oauth: NonNullable<ActiveSecret["oauth"]>;
  value: string;
};

function changed(): OAuthError {
  return oauthErrorValue(
    "OAUTH_CHANGED",
    "The OAuth account changed while the command was prepared. Try again.",
  );
}

export function secretErrorText(error: SecretBindError): string {
  if ("message" in error.data) return error.data.message;
  return error.type === "SECRET_UNKNOWN"
    ? `There is no secret or OAuth account with the key ${error.data.key}.`
    : `The secret ${error.data.key} has no value. Ask the user to enter it in Settings.`;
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
