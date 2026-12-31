import { randomBytes } from "node:crypto";

import type {
  CreateHttpHooksOptions,
  CreateHttpHooksResult,
  HttpHooks,
} from "@earendil-works/gondolin";

import { matchesSecretHost } from "../secrets/hosts.ts";
import {
  type ActiveSecret,
  SECRET_PLACEHOLDER_PATTERN,
  secretErrorText,
  type SecretRuntime,
} from "../secrets/SecretRuntime.ts";

export type SecretHookSource = Pick<
  SecretRuntime,
  "ensureOAuth" | "list" | "revision" | "onChange"
>;

export type SecretHookSdk = {
  createHttpHooks: (options: CreateHttpHooksOptions) => CreateHttpHooksResult;
  HttpRequestBlockedError: new (message?: string) => Error;
};

const SECURE_PROTOCOLS = new Set(["https:", "wss:"]);

export function createSecretHttpHooks(
  sdk: SecretHookSdk,
  secrets: SecretHookSource,
  allowedInternalHosts: readonly string[] | undefined = [],
): HttpHooks {
  const history = new Map<string, string[]>();
  const revealedValues = new Set<string>();
  let built: HookState | undefined;

  function remember() {
    for (const secret of secrets.list()) {
      if (secret.value === undefined) continue;
      if (secret.mode === "reveal") {
        revealedValues.add(secret.value);
        continue;
      }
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

  function current(): HookState {
    const revision = secrets.revision;
    if (built?.revision !== revision) {
      built = build(revision, secrets.list());
    }
    return built;
  }

  function build(revision: number, list: readonly ActiveSecret[]): HookState {
    const byPlaceholder = new Map(
      list.map((secret) => [secret.placeholder, secret]),
    );
    const injectValues = new Set(
      list.flatMap((secret) =>
        secret.mode === "inject" &&
        secret.value !== undefined &&
        !revealedValues.has(secret.value)
          ? [secret.value]
          : [],
      ),
    );
    const placeholders = new Set([...history.keys(), ...byPlaceholder.keys()]);
    const steps: {
      key: string;
      first: string;
      updates: string[];
      hosts: string[];
    }[] = [];

    for (const placeholder of placeholders) {
      const secret = byPlaceholder.get(placeholder);
      const active = secret?.mode === "inject" ? secret.value : undefined;
      const revoked = (history.get(placeholder) ?? []).filter(
        (value) => !revealedValues.has(value) && !injectValues.has(value),
      );
      const [first, ...updates] = [...revoked, active ?? disabledValue()];
      steps.push({
        key: placeholder,
        first,
        updates,
        hosts: active === undefined ? [] : [...(secret?.hosts ?? [])],
      });
    }

    const { httpHooks, secretManager } = sdk.createHttpHooks({
      secretPlaceholderMode: "unique",
      allowedInternalHosts: [...allowedInternalHosts],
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
    });
    for (const step of steps) {
      for (const value of step.updates) {
        secretManager.updateSecret(step.key, { value });
      }
    }
    return {
      revision,
      hooks: httpHooks,
      byPlaceholder,
      known: new Set(placeholders),
      injectValues: [...injectValues],
    };
  }

  return {
    isRequestAllowed: (request) =>
      current().hooks.isRequestAllowed?.(request) ?? true,
    isIpAllowed: (info) => current().hooks.isIpAllowed?.(info) ?? true,
    onRequest: async (request) => {
      const refs = checkRequest(request, current(), sdk);
      for (const ref of refs) {
        const result = await secrets.ensureOAuth(ref);
        if (result.isErr()) {
          throw new sdk.HttpRequestBlockedError(secretErrorText(result.error));
        }
      }
      const state = current();
      checkRequest(request, state, sdk);
      return state.hooks.onRequest?.(request);
    },
  };
}

type HookState = {
  readonly revision: number;
  readonly hooks: HttpHooks;
  readonly byPlaceholder: ReadonlyMap<string, ActiveSecret>;
  readonly known: ReadonlySet<string>;
  readonly injectValues: readonly string[];
};

function disabledValue(): string {
  return `disabled-${randomBytes(24).toString("hex")}`;
}

function outlookPath(url: URL) {
  return url.pathname
    .replace(/%([a-f0-9]{2})/giu, (_, hex: string) =>
      String.fromCharCode(Number.parseInt(hex, 16)),
    )
    .toLowerCase();
}

function checkRequest(
  request: Request,
  state: HookState,
  sdk: SecretHookSdk,
): string[] {
  const texts = requestTexts(request);
  const placeholders = findPlaceholders(texts);
  for (const placeholder of placeholders) {
    if (!state.known.has(placeholder)) {
      throw new sdk.HttpRequestBlockedError(
        "the request contains an unknown secret placeholder",
      );
    }
  }
  const url = new URL(request.url);
  if (
    !SECURE_PROTOCOLS.has(url.protocol) &&
    (placeholders.length > 0 ||
      texts.some((text) =>
        state.injectValues.some((value) => text.includes(value)),
      ))
  ) {
    throw new sdk.HttpRequestBlockedError("secrets are only sent over HTTPS");
  }
  if (
    url.hostname.replace(/\.$/u, "") === "outlook.office.com" &&
    ((request.method === "PUT" && request.headers.has("Content-Range")) ||
      outlookPath(url).includes("attachmentsessions") ||
      [...url.searchParams.keys()].some(
        (key) => key.toLowerCase() === "authtoken",
      ))
  )
    throw new sdk.HttpRequestBlockedError(
      "Use the mail tools for Outlook uploads",
    );
  const oauthRefs = new Set<string>();
  for (const placeholder of findPlaceholders(injectableRequestTexts(request))) {
    const secret = state.byPlaceholder.get(placeholder);
    if (secret?.oauth === undefined) continue;
    if (
      secret.key.startsWith("connection:") &&
      (url.protocol !== "https:" || url.port !== "")
    )
      throw new sdk.HttpRequestBlockedError("Connections require HTTPS");
    if (!secret.hosts.some((host) => matchesSecretHost(url.hostname, host))) {
      throw new sdk.HttpRequestBlockedError(
        "the OAuth account is not approved for this host",
      );
    }
    if (secret.key.startsWith("connection:outlook/")) {
      const path = outlookPath(url);
      if (
        path.includes("createuploadsession") ||
        path.includes("$batch") ||
        path.includes("%")
      )
        throw new sdk.HttpRequestBlockedError(
          "Use direct Graph requests and the mail tools for Outlook uploads",
        );
    }
    oauthRefs.add(secret.key);
  }
  return [...oauthRefs];
}

function findPlaceholders(texts: readonly string[]): string[] {
  return texts.flatMap((text) =>
    [...text.matchAll(SECRET_PLACEHOLDER_PATTERN)].map((match) => match[0]),
  );
}

function requestTexts(request: Request): string[] {
  const url = new URL(request.url);
  return [
    ...injectableRequestTexts(request),
    url.pathname,
    url.username,
    url.password,
  ];
}

function injectableRequestTexts(request: Request): string[] {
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
  return texts;
}
