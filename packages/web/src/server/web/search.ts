import * as z from "zod";

import { WebError } from "./errors";

const EXA_SEARCH_ENDPOINT = "https://api.exa.ai/search";
const EXA_MCP_ENDPOINT = "https://mcp.exa.ai/mcp";
const BRAVE_SEARCH_ENDPOINT = "https://api.search.brave.com/res/v1/web/search";
const MAX_RESPONSE_BYTES = 2 * 1024 * 1024;
const REQUEST_TIMEOUT_MS = 20_000;
const MAX_TITLE_LENGTH = 300;
const MAX_SNIPPET_LENGTH = 1_000;
const MAX_URL_LENGTH = 2_048;

export type SearchProvider = "exa" | "brave";

export type SearchResultEntry = {
  title: string;
  url: string;
  snippet: string;
  date?: string;
};

export type SearchResult = {
  provider: SearchProvider;
  results: SearchResultEntry[];
};

type SearchInput = {
  query: string;
  max_results?: number;
};

type SearchSettings = {
  provider: SearchProvider;
  apiKey?: string;
};

const ExaResponse = z.object({
  results: z.array(
    z.object({
      title: z.string().nullish(),
      url: z.string(),
      publishedDate: z.string().nullish(),
      highlights: z.array(z.string()).nullish(),
    }),
  ),
});

const BraveResponse = z.object({
  web: z
    .object({
      results: z.array(
        z.object({
          title: z.string(),
          url: z.string(),
          description: z.string().nullish(),
          page_age: z.string().nullish(),
          age: z.string().nullish(),
        }),
      ),
    })
    .optional(),
});

const McpEnvelope = z.object({
  result: z
    .object({
      content: z.array(
        z.object({
          type: z.string(),
          text: z.string().optional(),
        }),
      ),
      isError: z.boolean().optional(),
    })
    .optional(),
  error: z.unknown().optional(),
});

export async function searchWeb(
  input: SearchInput,
  settings: SearchSettings,
  signal?: AbortSignal,
  fetchImpl: typeof globalThis.fetch = globalThis.fetch,
): Promise<SearchResult> {
  const normalizedInput = validateInput(input);
  signal?.throwIfAborted();

  const timeoutError = new WebError("TIMEOUT", "Web search timed out.");
  const timeoutController = new AbortController();
  const timeout = setTimeout(() => {
    timeoutController.abort(timeoutError);
  }, REQUEST_TIMEOUT_MS);
  const requestSignal = signal
    ? AbortSignal.any([signal, timeoutController.signal])
    : timeoutController.signal;

  try {
    if (settings.provider === "exa") {
      return settings.apiKey
        ? await searchExaWithKey(
            normalizedInput,
            settings.apiKey,
            requestSignal,
            fetchImpl,
          )
        : await searchExaMcp(normalizedInput, requestSignal, fetchImpl);
    }

    if (!settings.apiKey) {
      throw new WebError(
        "NOT_CONFIGURED",
        "Brave Search requires an API key in Settings.",
      );
    }

    return await searchBrave(
      normalizedInput,
      settings.apiKey,
      requestSignal,
      fetchImpl,
    );
  } catch (error) {
    if (requestSignal.aborted) {
      requestSignal.throwIfAborted();
    }
    if (error instanceof WebError) {
      throw error;
    }
    throw new WebError(
      "UPSTREAM_FAILED",
      "Web search provider request failed.",
    );
  } finally {
    clearTimeout(timeout);
  }
}

function validateInput(input: SearchInput): Required<SearchInput> {
  const query = typeof input.query === "string" ? input.query.trim() : "";
  const maxResults = input.max_results ?? 5;
  const wordCount = query === "" ? 0 : query.split(/\s+/u).length;

  if (
    query === "" ||
    query.length > 600 ||
    wordCount > 75 ||
    !Number.isInteger(maxResults) ||
    maxResults < 1 ||
    maxResults > 10
  ) {
    throw new WebError("INVALID_INPUT", "Invalid web search input.");
  }

  return { query, max_results: maxResults };
}

async function searchExaWithKey(
  input: Required<SearchInput>,
  apiKey: string,
  signal: AbortSignal,
  fetchImpl: typeof globalThis.fetch,
): Promise<SearchResult> {
  const response = await request(
    fetchImpl,
    EXA_SEARCH_ENDPOINT,
    {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-api-key": apiKey,
      },
      body: JSON.stringify({
        query: input.query,
        numResults: input.max_results,
        type: "auto",
        contents: { highlights: { maxCharacters: MAX_SNIPPET_LENGTH } },
      }),
      redirect: "error",
      signal,
    },
    signal,
  );
  await assertSuccessful(response);
  assertContentType(response, "application/json");
  const parsed = ExaResponse.safeParse(await readJson(response, signal));

  if (!parsed.success) {
    throw invalidResponse();
  }

  return {
    provider: "exa",
    results: parsed.data.results
      .map((result) =>
        normalizeEntry({
          title: result.title ?? "",
          url: result.url,
          snippet: result.highlights?.join("\n") ?? "",
          ...(result.publishedDate == null
            ? {}
            : { date: result.publishedDate }),
        }),
      )
      .filter(isSearchResultEntry)
      .slice(0, input.max_results),
  };
}

async function searchExaMcp(
  input: Required<SearchInput>,
  signal: AbortSignal,
  fetchImpl: typeof globalThis.fetch,
): Promise<SearchResult> {
  const response = await request(
    fetchImpl,
    EXA_MCP_ENDPOINT,
    {
      method: "POST",
      headers: {
        accept: "application/json, text/event-stream",
        "content-type": "application/json",
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "tools/call",
        params: {
          name: "web_search_exa",
          arguments: {
            query: input.query,
            numResults: input.max_results,
            objective: `Find the most relevant sources for: ${input.query}`,
          },
        },
      }),
      redirect: "error",
      signal,
    },
    signal,
  );
  await assertSuccessful(response);

  const contentType = response.headers.get("content-type")?.toLowerCase() ?? "";
  const body = await readBody(response, signal);
  let envelopeValue: unknown;

  if (contentType.includes("text/event-stream")) {
    envelopeValue = parseSseEnvelope(body);
  } else if (contentType.includes("application/json")) {
    envelopeValue = parseJson(body);
  } else {
    throw new WebError(
      "UNSUPPORTED_CONTENT",
      "Web search provider returned unsupported content.",
    );
  }

  const envelope = McpEnvelope.safeParse(envelopeValue);
  if (!envelope.success) {
    throw invalidResponse();
  }
  if (envelope.data.error !== undefined) {
    throw mcpProviderError(envelopeValue);
  }
  if (envelope.data.result === undefined) {
    throw invalidResponse();
  }
  if (envelope.data.result.isError === true) {
    throw mcpProviderError(envelopeValue);
  }

  const text = envelope.data.result.content
    .filter((item) => item.type === "text" && item.text !== undefined)
    .map((item) => item.text)
    .join("\n");
  const results = parseMcpResults(text)
    .map(normalizeEntry)
    .filter(isSearchResultEntry)
    .slice(0, input.max_results);

  if (
    text !== "" &&
    results.length === 0 &&
    !/^\s*no (?:search |relevant )?results\b/iu.test(text)
  ) {
    throw invalidResponse();
  }

  return { provider: "exa", results };
}

async function searchBrave(
  input: Required<SearchInput>,
  apiKey: string,
  signal: AbortSignal,
  fetchImpl: typeof globalThis.fetch,
): Promise<SearchResult> {
  const url = new URL(BRAVE_SEARCH_ENDPOINT);
  url.searchParams.set("q", input.query);
  url.searchParams.set("count", String(input.max_results));
  url.searchParams.set("text_decorations", "false");

  const response = await request(
    fetchImpl,
    url,
    {
      method: "GET",
      headers: {
        accept: "application/json",
        "X-Subscription-Token": apiKey,
      },
      redirect: "error",
      signal,
    },
    signal,
  );
  await assertSuccessful(response);
  assertContentType(response, "application/json");
  const parsed = BraveResponse.safeParse(await readJson(response, signal));

  if (!parsed.success) {
    throw invalidResponse();
  }

  return {
    provider: "brave",
    results: (parsed.data.web?.results ?? [])
      .map((result) =>
        normalizeEntry({
          title: cleanMarkup(result.title),
          url: result.url,
          snippet: cleanMarkup(result.description ?? ""),
          ...(result.page_age == null && result.age == null
            ? {}
            : { date: result.page_age ?? result.age ?? "" }),
        }),
      )
      .filter(isSearchResultEntry)
      .slice(0, input.max_results),
  };
}

async function request(
  fetchImpl: typeof globalThis.fetch,
  input: string | URL,
  init: RequestInit,
  signal: AbortSignal,
): Promise<Response> {
  return await raceWithAbort(fetchImpl(input, init), signal);
}

async function assertSuccessful(response: Response): Promise<void> {
  if (response.status === 401 || response.status === 403) {
    await cancelBody(response);
    throw new WebError(
      "AUTH_FAILED",
      "Web search provider rejected the credentials.",
    );
  }
  if (response.status === 429) {
    await cancelBody(response);
    throw new WebError(
      "RATE_LIMITED",
      "Web search provider rate limit reached.",
    );
  }
  if (!response.ok) {
    await cancelBody(response);
    throw new WebError(
      "UPSTREAM_FAILED",
      "Web search provider is unavailable.",
    );
  }
}

function assertContentType(response: Response, expected: string): void {
  if (!response.headers.get("content-type")?.toLowerCase().includes(expected)) {
    void cancelBody(response);
    throw new WebError(
      "UNSUPPORTED_CONTENT",
      "Web search provider returned unsupported content.",
    );
  }
}

async function readJson(
  response: Response,
  signal: AbortSignal,
): Promise<unknown> {
  return parseJson(await readBody(response, signal));
}

async function readBody(
  response: Response,
  signal: AbortSignal,
): Promise<string> {
  if (response.body === null) {
    throw invalidResponse();
  }

  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let length = 0;

  try {
    while (true) {
      const part = await raceWithAbort(reader.read(), signal);
      if (part.done) {
        break;
      }
      length += part.value.byteLength;
      if (length > MAX_RESPONSE_BYTES) {
        await reader.cancel();
        throw new WebError(
          "INVALID_RESPONSE",
          "Web search provider response was too large.",
        );
      }
      chunks.push(part.value);
    }
  } catch (error) {
    await reader.cancel().catch(() => undefined);
    throw error;
  } finally {
    reader.releaseLock();
  }

  const bytes = new Uint8Array(length);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder().decode(bytes);
}

function parseJson(body: string): unknown {
  try {
    return JSON.parse(body);
  } catch {
    throw invalidResponse();
  }
}

function parseSseEnvelope(body: string): unknown {
  const dataPayloads = body
    .split(/\r?\n\r?\n/u)
    .map((event) =>
      event
        .split(/\r?\n/u)
        .filter((line) => line.startsWith("data:"))
        .map((line) => line.slice(5).trimStart())
        .join("\n"),
    )
    .filter((data) => data !== "" && data !== "[DONE]");

  if (dataPayloads.length === 0) {
    throw invalidResponse();
  }

  return parseJson(dataPayloads.at(-1) ?? "");
}

function parseMcpResults(text: string): SearchResultEntry[] {
  const records: string[][] = [];
  let current: string[] | undefined;

  for (const line of text.split(/\r?\n/u)) {
    if (line.startsWith("Title:")) {
      if (current !== undefined) {
        records.push(current);
      }
      current = [line];
    } else if (current !== undefined) {
      current.push(line);
    }
  }
  if (current !== undefined) {
    records.push(current);
  }

  return records.flatMap((record) => {
    const title = record[0]?.slice("Title:".length).trim() ?? "";
    const urlLine = record.find((line) => line.startsWith("URL:"));
    if (urlLine === undefined) {
      return [];
    }
    const dateLine = record.find((line) => line.startsWith("Published:"));
    const snippet = record
      .filter(
        (line, index) =>
          index > 0 &&
          !line.startsWith("URL:") &&
          !line.startsWith("Published:") &&
          !line.startsWith("Author:") &&
          line.trim() !== "Highlights:",
      )
      .join("\n")
      .trim();
    const date = dateLine?.slice("Published:".length).trim();

    return [
      {
        title: title === "N/A" ? "" : title,
        url: urlLine.slice("URL:".length).trim(),
        snippet,
        ...(date === undefined || date === "" || date === "N/A"
          ? {}
          : { date }),
      },
    ];
  });
}

function normalizeEntry(
  entry: SearchResultEntry,
): SearchResultEntry | undefined {
  const url = normalizeUrl(entry.url);
  if (url === undefined) {
    return undefined;
  }

  const date = entry.date?.slice(0, 100);
  return {
    title: entry.title.slice(0, MAX_TITLE_LENGTH),
    url,
    snippet: entry.snippet.slice(0, MAX_SNIPPET_LENGTH),
    ...(date === undefined || date === "" ? {} : { date }),
  };
}

function normalizeUrl(value: string): string | undefined {
  if (value.length > MAX_URL_LENGTH) {
    return undefined;
  }
  try {
    const url = new URL(value);
    return url.protocol === "http:" || url.protocol === "https:"
      ? url.toString()
      : undefined;
  } catch {
    return undefined;
  }
}

function isSearchResultEntry(
  entry: SearchResultEntry | undefined,
): entry is SearchResultEntry {
  return entry !== undefined;
}

function cleanMarkup(value: string): string {
  return decodeEntities(value.replace(/<[^>]*>/gu, " "))
    .replace(/\s+/gu, " ")
    .trim();
}

function decodeEntities(value: string): string {
  const named: Record<string, string> = {
    amp: "&",
    apos: "'",
    gt: ">",
    lt: "<",
    nbsp: " ",
    quot: '"',
  };
  return value.replace(
    /&(#\d+|#x[\da-f]+|amp|apos|gt|lt|nbsp|quot);/giu,
    (entity, name: string) => {
      if (name.startsWith("#")) {
        const hexadecimal = name[1]?.toLowerCase() === "x";
        const codePoint = Number.parseInt(
          name.slice(hexadecimal ? 2 : 1),
          hexadecimal ? 16 : 10,
        );
        try {
          return String.fromCodePoint(codePoint);
        } catch {
          return entity;
        }
      }
      return named[name.toLowerCase()] ?? entity;
    },
  );
}

function mcpProviderError(envelope: unknown): WebError {
  const serialized = JSON.stringify(envelope)?.toLowerCase() ?? "";
  if (serialized.includes("rate limit") || serialized.includes('"code":429')) {
    return new WebError(
      "RATE_LIMITED",
      "Web search provider rate limit reached.",
    );
  }
  if (
    serialized.includes("unauthorized") ||
    serialized.includes("authentication") ||
    serialized.includes("invalid api key")
  ) {
    return new WebError(
      "AUTH_FAILED",
      "Web search provider rejected the credentials.",
    );
  }
  return new WebError("UPSTREAM_FAILED", "Web search provider is unavailable.");
}

function invalidResponse(): WebError {
  return new WebError(
    "INVALID_RESPONSE",
    "Web search provider returned an invalid response.",
  );
}

async function cancelBody(response: Response): Promise<void> {
  await response.body?.cancel().catch(() => undefined);
}

function raceWithAbort<T>(
  promise: Promise<T>,
  signal: AbortSignal,
): Promise<T> {
  signal.throwIfAborted();
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => {
      reject(signal.reason as Error);
    };
    signal.addEventListener("abort", onAbort, { once: true });
    promise.then(
      (value) => {
        signal.removeEventListener("abort", onAbort);
        resolve(value);
      },
      (error: unknown) => {
        signal.removeEventListener("abort", onAbort);
        reject(
          error instanceof Error
            ? error
            : new Error("Web search provider request failed."),
        );
      },
    );
  });
}
