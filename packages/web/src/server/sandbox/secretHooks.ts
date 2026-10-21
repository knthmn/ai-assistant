import { randomBytes } from "node:crypto";

import type {
  CreateHttpHooksOptions,
  CreateHttpHooksResult,
  HttpHooks,
} from "@earendil-works/gondolin";

import {
  type ActiveSecret,
  SECRET_PLACEHOLDER_PATTERN,
  type SecretRuntime,
} from "../secrets/SecretRuntime.ts";

export type SecretHookSource = Pick<
  SecretRuntime,
  "list" | "revision" | "onChange"
>;

type SecretHookSdk = {
  createHttpHooks: (options: CreateHttpHooksOptions) => CreateHttpHooksResult;
  HttpRequestBlockedError: new (message?: string) => Error;
};

const SECURE_PROTOCOLS = new Set(["https:", "wss:"]);

export function createSecretHttpHooks(
  sdk: SecretHookSdk,
  secrets: SecretHookSource,
): HttpHooks {
  const history = new Map<string, string[]>();
  let built: { revision: number; hooks: HttpHooks } | undefined;

  function remember() {
    for (const secret of secrets.list()) {
      if (secret.mode !== "inject" || secret.value === undefined) continue;
      const used = history.get(secret.placeholder) ?? [];
      if (used.at(-1) !== secret.value) {
        history.set(secret.placeholder, [
          ...used.filter((value) => value !== secret.value),
          secret.value,
        ]);
      }
    }
  }
  remember();
  secrets.onChange(remember);

  function current(): HttpHooks {
    const revision = secrets.revision;
    if (built?.revision !== revision) {
      built = { revision, hooks: build(secrets.list()) };
    }
    return built.hooks;
  }

  function build(list: readonly ActiveSecret[]): HttpHooks {
    const revealValues = new Set(
      list.flatMap((secret) =>
        secret.mode === "reveal" && secret.value !== undefined
          ? [secret.value]
          : [],
      ),
    );
    const known = new Set(list.map((secret) => secret.placeholder));
    const injectValues = list.flatMap((secret) =>
      secret.mode === "inject" && secret.value !== undefined
        ? [secret.value]
        : [],
    );
    const steps: {
      key: string;
      first: string;
      updates: string[];
      hosts: string[];
    }[] = [];

    for (const secret of list) {
      const active =
        secret.mode === "inject" && secret.value !== undefined
          ? secret.value
          : undefined;
      const revoked = (history.get(secret.placeholder) ?? []).filter(
        (value) => !revealValues.has(value) && !injectValues.includes(value),
      );
      const [first, ...updates] = [...revoked, active ?? disabledValue()];
      steps.push({
        key: secret.placeholder,
        first,
        updates,
        hosts: active === undefined ? [] : [...secret.hosts],
      });
    }

    const { httpHooks, secretManager } = sdk.createHttpHooks({
      secretPlaceholderMode: "unique",
      replaceSecretsInQuery: true,
      secrets: Object.fromEntries(
        steps.map((step) => [
          step.key,
          {
            placeholder: step.key,
            value: step.first,
            hosts: step.hosts,
          },
        ]),
      ),
      onRequest: (request) => {
        checkRequest(request, known, injectValues, sdk);
      },
    });
    for (const step of steps) {
      for (const value of step.updates) {
        secretManager.updateSecret(step.key, { value });
      }
    }
    return httpHooks;
  }

  return {
    isRequestAllowed: (request) =>
      current().isRequestAllowed?.(request) ?? true,
    isIpAllowed: (info) => current().isIpAllowed?.(info) ?? true,
    onRequest: (request) => current().onRequest?.(request),
  };
}

function disabledValue(): string {
  return `disabled-${randomBytes(24).toString("hex")}`;
}

function checkRequest(
  request: Request,
  known: ReadonlySet<string>,
  injectValues: readonly string[],
  sdk: SecretHookSdk,
): void {
  const texts = requestTexts(request);
  const placeholders = texts.flatMap((text) =>
    [...text.matchAll(SECRET_PLACEHOLDER_PATTERN)].map((match) => match[0]),
  );
  for (const placeholder of placeholders) {
    if (!known.has(placeholder)) {
      throw new sdk.HttpRequestBlockedError(
        "the request contains an unknown secret placeholder",
      );
    }
  }
  const secure = SECURE_PROTOCOLS.has(new URL(request.url).protocol);
  if (secure) return;
  if (
    placeholders.length > 0 ||
    texts.some((text) => injectValues.some((value) => text.includes(value)))
  ) {
    throw new sdk.HttpRequestBlockedError("secrets are only sent over HTTPS");
  }
}

function requestTexts(request: Request): string[] {
  const texts: string[] = [];
  request.headers.forEach((value, name) => {
    texts.push(value);
    if (/^(proxy-)?authorization$/i.test(name)) {
      const basic = /^Basic\s+(\S+)\s*$/i.exec(value);
      if (basic?.[1] !== undefined) {
        texts.push(Buffer.from(basic[1], "base64").toString("utf8"));
      }
    }
  });
  const url = new URL(request.url);
  for (const [name, value] of url.searchParams) {
    texts.push(name, value);
  }
  texts.push(url.pathname, url.username, url.password);
  return texts;
}
