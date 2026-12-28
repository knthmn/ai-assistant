import type { JsonValue } from "@earendil-works/chord/json";
import type {
  Extension,
  ToolExecutionApi,
  ToolExecutionResult,
  ToolPark,
  ToolRegistration,
} from "@earendil-works/pi-durable";

type Skipped = Parameters<ToolExecutionApi["output"]>[1];

export type Redactor = {
  redact(text: string): string;
  redactPartial(text: string): string;
  createStream(emit: (text: string, skipped: Skipped) => void): RedactingStream;
};

type RedactingStream = {
  push(chunk: string | Uint8Array, skipped?: Skipped): void;
  flush(): void;
};

export type RedactionSource = {
  readonly revision: number;
  redactions(): ReadonlyMap<string, string>;
};

const HOLD_LIMIT = 4;

type Known = { value: string; key: string };
type Matcher = { known: readonly Known[]; longest: number };
type Match = { start: number; end: number; key: string };

function redactionLabel(key: string): string {
  return `[secret ${key}]`;
}

function findMatches(text: string, known: readonly Known[]): Match[] {
  const found: Match[] = [];
  for (const { value, key } of known) {
    let start = text.indexOf(value);
    while (start !== -1) {
      found.push({ start, end: start + value.length, key });
      start = text.indexOf(value, start + 1);
    }
  }
  found.sort((a, b) => a.start - b.start || b.end - a.end);
  const merged: Match[] = [];
  for (const match of found) {
    const last = merged.at(-1);
    if (last === undefined || match.start >= last.end) {
      merged.push({ ...match });
      continue;
    }
    if (match.end <= last.end) continue;
    last.end = match.end;
    if (!last.key.split(", ").includes(match.key)) {
      last.key = `${last.key}, ${match.key}`;
    }
  }
  return merged;
}

function replaceMatches(text: string, matches: readonly Match[]): string {
  let result = "";
  let offset = 0;
  for (const match of matches) {
    result += text.slice(offset, match.start) + redactionLabel(match.key);
    offset = match.end;
  }
  return result + text.slice(offset);
}

export function createRedactor(source: RedactionSource): Redactor {
  let cached: { revision: number; matcher: Matcher | undefined } | undefined;

  function matcher(): Matcher | undefined {
    if (cached?.revision !== source.revision) {
      const known = [...source.redactions()]
        .map(([value, key]) => ({ value, key }))
        .sort((a, b) => b.value.length - a.value.length);
      cached = {
        revision: source.revision,
        matcher:
          known.length === 0
            ? undefined
            : { known, longest: known[0]?.value.length ?? 0 },
      };
    }
    return cached.matcher;
  }

  function redactWith(current: Matcher | undefined, text: string): string {
    if (current === undefined || text === "") return text;
    return replaceMatches(text, findMatches(text, current.known));
  }

  return {
    redact: (text) => redactWith(matcher(), text),
    redactPartial(text) {
      const current = matcher();
      if (current === undefined) return text;
      const matches = findMatches(text, current.known);
      let cut = partialMatchStart(text, current);
      const covering = matches.find(
        (match) => match.start <= cut && match.end > cut,
      );
      if (covering !== undefined) cut = covering.end;
      return replaceMatches(
        text.slice(0, cut),
        matches.filter((match) => match.end <= cut),
      );
    },
    createStream(emit) {
      const decoder = new TextDecoder();
      let pending = "";

      function send(text: string, skipped: Skipped) {
        if (text !== "" || skipped !== undefined) emit(text, skipped);
      }

      function flush(skipped?: Skipped) {
        const text = pending + decoder.decode();
        pending = "";
        send(redactWith(matcher(), text), skipped);
      }

      return {
        push(chunk, skipped) {
          if (skipped !== undefined) flush(skipped);
          const decoded =
            typeof chunk === "string"
              ? decoder.decode() + chunk
              : decoder.decode(chunk, { stream: true });
          const text = pending + decoded;
          const current = matcher();
          if (current === undefined) {
            pending = "";
            send(text, undefined);
            return;
          }
          const matches = findMatches(text, current.known);
          let cut = Math.max(0, text.length - (current.longest - 1));
          for (const match of matches) {
            if (match.start >= cut) break;
            if (match.end > cut) {
              const held = text.length - match.start;
              cut =
                held <= current.longest * HOLD_LIMIT ? match.start : match.end;
              break;
            }
          }
          if (cut > 0 && cut < text.length && isHighSurrogate(text, cut - 1)) {
            cut--;
          }
          pending = text.slice(cut);
          send(
            replaceMatches(
              text.slice(0, cut),
              matches.filter((match) => match.end <= cut),
            ),
            undefined,
          );
        },
        flush: () => {
          flush();
        },
      };
    },
  };
}

function partialMatchStart(text: string, matcher: Matcher): number {
  const first = Math.max(0, text.length - (matcher.longest - 1));
  for (let start = first; start < text.length; start++) {
    const tail = text.slice(start);
    if (
      matcher.known.some(
        ({ value }) => value.length > tail.length && value.startsWith(tail),
      )
    ) {
      return start;
    }
  }
  return text.length;
}

function isHighSurrogate(text: string, index: number): boolean {
  const code = text.charCodeAt(index);
  return code >= 0xd800 && code <= 0xdbff;
}

export function redactJson<T extends JsonValue | undefined>(
  redactor: Pick<Redactor, "redact">,
  value: T,
): T {
  if (typeof value === "string") return redactor.redact(value) as T;
  if (Array.isArray(value)) {
    return value.map((item) => redactJson(redactor, item)) as T;
  }
  if (value !== null && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value).map(([key, item]) => [
        key,
        redactJson(redactor, item),
      ]),
    ) as T;
  }
  return value;
}

export function redactResult<TDetails extends JsonValue>(
  redactor: Pick<Redactor, "redact">,
  result: ToolExecutionResult<TDetails>,
): ToolExecutionResult<TDetails> {
  return {
    ...result,
    ...(result.output === undefined
      ? {}
      : {
          output: result.output.map((block) =>
            block.type === "text"
              ? { ...block, text: redactor.redact(block.text) }
              : block,
          ),
        }),
    ...(result.structuredOutput === undefined
      ? {}
      : { structuredOutput: redactJson(redactor, result.structuredOutput) }),
    ...(result.details === undefined
      ? {}
      : { details: redactJson(redactor, result.details) }),
    ...(result.diagnostics === undefined
      ? {}
      : {
          diagnostics: result.diagnostics.map((diagnostic) => ({
            ...diagnostic,
            message: redactor.redact(diagnostic.message),
          })),
        }),
  };
}

export function redactTool<T extends ToolRegistration>(
  tool: T,
  redactor: Redactor,
): T {
  return {
    ...tool,
    async execute(args, api, context) {
      const stream = redactor.createStream((text, skipped) => {
        api.output(text, skipped);
      });
      const wrapped: ToolExecutionApi = {
        ...api,
        output: (chunk, skipped) => {
          stream.push(chunk, skipped);
        },
        outputWindow: undefined,
        retainedOutput: () => {
          stream.flush();
          return api.retainedOutput();
        },
        diagnostic: (diagnostic) => {
          api.diagnostic({
            ...diagnostic,
            message: redactor.redact(diagnostic.message),
          });
        },
        details: (value, detailsContext) =>
          api.details(redactJson(redactor, value), detailsContext),
      };
      let result: ToolExecutionResult | ToolPark;
      try {
        result = await tool.execute(args, wrapped, context);
      } catch (error) {
        stream.flush();
        if (!(error instanceof Error)) {
          throw new Error(redactor.redact(String(error)));
        }
        const redacted = new Error(redactor.redact(error.message));
        redacted.name = error.name;
        throw redacted;
      }
      stream.flush();
      if (result.kind !== undefined) return result;
      return redactResult(redactor, result);
    },
  };
}

export function redactErrorForLog(
  redactor: Pick<Redactor, "redact">,
  error: unknown,
): { type: string; message: string; stack?: string } {
  if (!(error instanceof Error)) {
    return { type: typeof error, message: redactor.redact(String(error)) };
  }
  return {
    type: error.name,
    message: redactor.redact(error.message),
    ...(error.stack === undefined
      ? {}
      : { stack: redactor.redact(error.stack) }),
  };
}

export function redactExtension(
  extension: Extension,
  redactor: Redactor,
): Extension {
  if (extension.tools === undefined) return extension;
  return {
    ...extension,
    tools: extension.tools.map((tool) => redactTool(tool, redactor)),
  };
}
