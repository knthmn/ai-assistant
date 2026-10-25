import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";

import { type JSValueHandle, QuickJS } from "quickjs-wasi";

export const HANDLER_TIME_LIMIT_MS = 1000;
export const HANDLER_MEMORY_LIMIT_BYTES = 64 * 1024 * 1024;
export const HANDLER_NOTE_MAX_LENGTH = 1000;
export const HANDLER_RESPONSE_BODY_MAX_BYTES = 1024 * 1024;
export const RESERVED_RESPONSE_HEADERS = [
  "set-cookie",
  "clear-site-data",
  "location",
  "refresh",
  "content-security-policy",
  "x-content-type-options",
  "content-length",
  "transfer-encoding",
  "connection",
  "keep-alive",
  "upgrade",
  "trailer",
  "te",
] as const;
const ERROR_MAX_LENGTH = 1000;
const EXTENSIONS = ["crypto", "encoding", "url", "headers"] as const;
const TIMEOUT_MESSAGE = `The handler ran longer than ${String(HANDLER_TIME_LIMIT_MS)} ms.`;

const PRELUDE = `
globalThis.__webhookRequest = (meta, body) => {
  const decode = () => new TextDecoder().decode(body);
  return Object.freeze({
    id: meta.id,
    method: meta.method,
    query: new URLSearchParams(meta.query),
    headers: new Headers(meta.headers),
    body,
    text: decode,
    json: () => JSON.parse(decode()),
  });
};
globalThis.__webhookCall = (handle, request, webhook) =>
  Promise.resolve().then(() => handle(request, webhook));
`;

export type HandlerRequest = {
  id: string;
  method: string;
  query: string;
  headers: readonly (readonly [string, string])[];
  body: Uint8Array;
};

type HandlerWebhook = { name: string; secret: string | undefined };

export type HandlerResponse = {
  status: number;
  headers: [string, string][];
  body: string;
};

export type HandlerResult =
  | { type: "wake"; note: string | null; response: HandlerResponse | null }
  | { type: "drop"; note: string | null; response: HandlerResponse | null }
  | { type: "error"; message: string };

type Modules = {
  wasm: WebAssembly.Module;
  extensions: { name: string; wasm: WebAssembly.Module }[];
};

let modules: Promise<Modules> | undefined;

function loadModules(): Promise<Modules> {
  modules ??= (async () => {
    const require = createRequire(import.meta.url);
    const compile = async (specifier: string) =>
      WebAssembly.compile(await readFile(require.resolve(specifier)));
    const [wasm, ...extensions] = await Promise.all([
      compile("quickjs-wasi/quickjs.wasm"),
      ...EXTENSIONS.map((name) => compile(`quickjs-wasi/${name}.so`)),
    ]);
    return {
      wasm: wasm,
      extensions: EXTENSIONS.map((name, index) => ({
        name,
        wasm: extensions[index] as WebAssembly.Module,
      })),
    };
  })().catch((error: unknown) => {
    modules = undefined;
    throw error;
  });
  return modules;
}

export async function checkWebhookHandler(
  source: string,
): Promise<string | undefined> {
  const result = await withVm(async (vm) => {
    loadHandler(vm, source).dispose();
    return Promise.resolve({
      type: "wake",
      note: null,
      response: null,
    } as const);
  });
  return result.type === "error" ? result.message : undefined;
}

export function runWebhookHandler(
  source: string,
  request: HandlerRequest,
  webhook: HandlerWebhook,
): Promise<HandlerResult> {
  return withVm(async (vm) => {
    using handle = loadHandler(vm, source);
    using factory = vm.global.getProp("__webhookRequest");
    using call = vm.global.getProp("__webhookCall");
    using meta = vm.hostToHandle({
      id: request.id,
      method: request.method,
      query: request.query,
      headers: request.headers.map(([name, value]) => [name, value]),
    });
    using body = vm.newUint8Array(request.body);
    using guestRequest = vm.callFunction(factory, vm.undefined, meta, body);
    using guestWebhook = vm.hostToHandle(
      webhook.secret === undefined
        ? { name: webhook.name }
        : { name: webhook.name, secret: webhook.secret },
    );
    using promise = vm.callFunction(
      call,
      vm.undefined,
      handle,
      guestRequest,
      guestWebhook,
    );
    return parseResult(vm.dump(await settle(vm, promise)));
  });
}

async function withVm(
  run: (vm: QuickJS) => Promise<HandlerResult>,
): Promise<HandlerResult> {
  let deadline = Infinity;
  let vm: QuickJS | undefined;
  try {
    const { wasm, extensions } = await loadModules();
    deadline = Date.now() + HANDLER_TIME_LIMIT_MS;
    vm = await QuickJS.create({
      wasm,
      extensions,
      memoryLimit: HANDLER_MEMORY_LIMIT_BYTES,
      interruptHandler: () => Date.now() > deadline,
    });
    vm.evalCode(PRELUDE, "prelude.js").dispose();
    return await run(vm);
  } catch (error) {
    return { type: "error", message: describeError(error, deadline) };
  } finally {
    vm?.dispose();
  }
}

function loadHandler(vm: QuickJS, source: string): JSValueHandle {
  vm.evalCode(source, "handler.js").dispose();
  const handle = vm.global.getProp("handle");
  if (vm.typeof(handle) !== "function") {
    handle.dispose();
    throw new HandlerError(
      "The handler must define a function named handle(request, webhook).",
    );
  }
  return handle;
}

async function settle(
  vm: QuickJS,
  promise: JSValueHandle,
): Promise<JSValueHandle> {
  for (;;) {
    const ran = vm.executePendingJobs();
    if (promise.promiseState !== 0 || ran === 0) break;
    await Promise.resolve();
  }
  if (promise.promiseState === 0) {
    throw new HandlerError(
      "handle did not finish: it waits for something that never happens.",
    );
  }
  const result = await vm.resolvePromise(promise);
  if ("error" in result) {
    using error = result.error;
    throw new HandlerError(formatGuestError(vm.dump(error)));
  }
  return result.value;
}

function parseResult(value: unknown): HandlerResult {
  if (
    typeof value !== "object" ||
    value === null ||
    !("wake" in value) ||
    typeof value.wake !== "boolean"
  ) {
    return {
      type: "error",
      message: "handle must return an object like { wake: true, note: '…' }.",
    };
  }
  const note = "note" in value ? value.note : undefined;
  if (note !== undefined && note !== null && typeof note !== "string") {
    return { type: "error", message: "note must be a string." };
  }
  const text =
    typeof note === "string" && note.trim() !== ""
      ? note.slice(0, HANDLER_NOTE_MAX_LENGTH)
      : null;
  const response = parseResponse(
    "response" in value ? value.response : undefined,
  );
  return { type: value.wake ? "wake" : "drop", note: text, response };
}

function parseResponse(value: unknown): HandlerResponse | null {
  if (value === undefined || value === null) return null;
  if (typeof value !== "object") {
    throw new HandlerError(
      "response must be an object like { status: 200, headers: { 'content-type': 'text/plain' }, body: '…' }.",
    );
  }
  const status = "status" in value ? value.status : 200;
  if (
    typeof status !== "number" ||
    !Number.isInteger(status) ||
    status < 200 ||
    status > 599
  ) {
    throw new HandlerError(
      "response.status must be an integer from 200 to 599.",
    );
  }
  const body = "body" in value ? value.body : "";
  if (typeof body !== "string") {
    throw new HandlerError("response.body must be a string.");
  }
  if (
    new TextEncoder().encode(body).byteLength > HANDLER_RESPONSE_BODY_MAX_BYTES
  ) {
    throw new HandlerError(
      `response.body must be at most ${String(HANDLER_RESPONSE_BODY_MAX_BYTES)} bytes.`,
    );
  }
  return {
    status,
    headers: parseResponseHeaders(
      "headers" in value ? value.headers : undefined,
    ),
    body,
  };
}

function parseResponseHeaders(value: unknown): [string, string][] {
  if (value === undefined || value === null) return [];
  const entries = Array.isArray(value)
    ? value
    : typeof value === "object"
      ? Object.entries(value)
      : undefined;
  if (
    entries === undefined ||
    !entries.every(
      (entry): entry is [string, string] =>
        Array.isArray(entry) &&
        entry.length === 2 &&
        typeof entry[0] === "string" &&
        typeof entry[1] === "string",
    )
  ) {
    throw new HandlerError(
      "response.headers must be an object of strings or an array of [name, value] pairs.",
    );
  }
  let headers: Headers;
  try {
    headers = new Headers(entries);
  } catch {
    throw new HandlerError("response.headers has an invalid name or value.");
  }
  const reserved = [...headers.keys()].find((name) =>
    (RESERVED_RESPONSE_HEADERS as readonly string[]).includes(name),
  );
  if (reserved !== undefined) {
    throw new HandlerError(
      `response.headers cannot set ${reserved}: the server sets it.`,
    );
  }
  return [...headers];
}

class HandlerError extends Error {}

function describeError(error: unknown, deadline: number): string {
  let message: string;
  if (error instanceof HandlerError) {
    message = error.message;
  } else if (error instanceof Error) {
    message =
      error.message === "interrupted" || Date.now() > deadline
        ? TIMEOUT_MESSAGE
        : `${error.name}: ${error.message}`;
  } else {
    message = String(error);
  }
  return message.slice(0, ERROR_MAX_LENGTH);
}

function formatGuestError(value: unknown): string {
  if (typeof value === "object" && value !== null) {
    const name = "name" in value ? String(value.name) : "Error";
    const message = "message" in value ? String(value.message) : "";
    if (message === "interrupted") return TIMEOUT_MESSAGE;
    return `${name}: ${message}`;
  }
  return String(value);
}
