import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import { WebError } from "./errors";
import { searchWeb } from "./search";

function jsonResponse(body: unknown, init: ResponseInit = {}): Response {
  const headers = new Headers(init.headers);
  headers.set("content-type", "application/json");
  return new Response(JSON.stringify(body), { ...init, headers });
}

function requestBody(init: RequestInit | undefined): string {
  if (typeof init?.body !== "string") {
    throw new TypeError("Expected a string request body.");
  }
  return init.body;
}

function errorCode(error: unknown): string | undefined {
  return error instanceof WebError ? error.code : undefined;
}

afterEach(() => {
  vi.useRealTimers();
});

describe("searchWeb", () => {
  it("uses the keyed Exa REST endpoint and normalizes results", async () => {
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(
      jsonResponse({
        requestId: "ignored",
        results: [
          {
            title: "Result",
            url: "https://example.com/article",
            publishedDate: "2026-10-20",
            highlights: ["First", "Second"],
            score: 1,
          },
          {
            title: "Unsafe",
            url: "file:///etc/passwd",
            highlights: ["ignored"],
          },
        ],
      }),
    );

    const result = await searchWeb(
      { query: "  current topic  ", max_results: 3 },
      { provider: "exa", apiKey: "exa-secret" },
      undefined,
      fetchImpl,
    );

    expect(result).toEqual({
      provider: "exa",
      results: [
        {
          title: "Result",
          url: "https://example.com/article",
          snippet: "First\nSecond",
          date: "2026-10-20",
        },
      ],
    });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    const [url, init] = fetchImpl.mock.calls[0] ?? [];
    expect(url).toBe("https://api.exa.ai/search");
    expect(init).toMatchObject({
      method: "POST",
      redirect: "error",
      headers: {
        "content-type": "application/json",
        "x-api-key": "exa-secret",
      },
    });
    expect(JSON.parse(requestBody(init))).toEqual({
      query: "current topic",
      numResults: 3,
      type: "auto",
      contents: { highlights: { maxCharacters: 1000 } },
    });
  });

  it("uses hosted Exa MCP without a key and parses SSE source records", async () => {
    const payload = {
      jsonrpc: "2.0",
      id: 1,
      result: {
        content: [
          {
            type: "text",
            text: [
              "Title: First source",
              "URL: https://one.example/path",
              "Published: 2026-10-19",
              "Author: Someone",
              "Highlights:",
              "> useful excerpt",
              "",
              "Title: Second source",
              "URL: http://two.example/",
              "Published: N/A",
              "Highlights:",
              "another excerpt",
            ].join("\n"),
          },
        ],
      },
    };
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(`event: message\ndata: ${JSON.stringify(payload)}\n\n`, {
        headers: { "content-type": "text/event-stream; charset=utf-8" },
      }),
    );

    const result = await searchWeb(
      { query: "topic", max_results: 2 },
      { provider: "exa" },
      undefined,
      fetchImpl,
    );

    expect(result).toEqual({
      provider: "exa",
      results: [
        {
          title: "First source",
          url: "https://one.example/path",
          snippet: "> useful excerpt",
          date: "2026-10-19",
        },
        {
          title: "Second source",
          url: "http://two.example/",
          snippet: "another excerpt",
        },
      ],
    });
    const [url, init] = fetchImpl.mock.calls[0] ?? [];
    expect(url).toBe("https://mcp.exa.ai/mcp");
    expect(init).toMatchObject({
      method: "POST",
      redirect: "error",
      headers: {
        accept: "application/json, text/event-stream",
        "content-type": "application/json",
      },
    });
    expect(JSON.parse(requestBody(init))).toEqual({
      jsonrpc: "2.0",
      id: 1,
      method: "tools/call",
      params: {
        name: "web_search_exa",
        arguments: {
          query: "topic",
          numResults: 2,
          objective: "Find the most relevant sources for: topic",
        },
      },
    });
  });

  it("accepts a JSON MCP envelope and an empty result", async () => {
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(
      jsonResponse({
        jsonrpc: "2.0",
        id: 1,
        result: { content: [{ type: "text", text: "" }] },
      }),
    );

    await expect(
      searchWeb(
        { query: "nothing" },
        { provider: "exa" },
        undefined,
        fetchImpl,
      ),
    ).resolves.toEqual({ provider: "exa", results: [] });
  });

  it("maps MCP tool errors without exposing their text", async () => {
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(
      jsonResponse({
        jsonrpc: "2.0",
        id: 1,
        result: {
          isError: true,
          content: [
            { type: "text", text: "Rate limit reached: raw provider detail" },
          ],
        },
      }),
    );

    const request = searchWeb(
      { query: "topic" },
      { provider: "exa" },
      undefined,
      fetchImpl,
    );

    await expect(request).rejects.toSatisfy(
      (error: unknown) =>
        errorCode(error) === "RATE_LIMITED" &&
        error instanceof Error &&
        !error.message.includes("raw provider detail"),
    );
  });

  it("requires a key for Brave without making a request", async () => {
    const fetchImpl = vi.fn<typeof fetch>();

    await expect(
      searchWeb(
        { query: "topic" },
        { provider: "brave" },
        undefined,
        fetchImpl,
      ),
    ).rejects.toMatchObject({ code: "NOT_CONFIGURED" });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("uses Brave query parameters and removes snippet markup", async () => {
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(
      jsonResponse({
        type: "search",
        web: {
          results: [
            {
              title: "A &amp; <strong>B</strong>",
              url: "https://example.org/a",
              description: "One&nbsp;<b>two</b> &#x26; three",
              page_age: "2026-10-18",
              extra: true,
            },
          ],
        },
      }),
    );

    const result = await searchWeb(
      { query: "a/b c", max_results: 4 },
      { provider: "brave", apiKey: "brave-secret" },
      undefined,
      fetchImpl,
    );

    expect(result.results).toEqual([
      {
        title: "A & B",
        url: "https://example.org/a",
        snippet: "One two & three",
        date: "2026-10-18",
      },
    ]);
    const [url, init] = fetchImpl.mock.calls[0] ?? [];
    expect(url instanceof URL ? url.href : url).toBe(
      "https://api.search.brave.com/res/v1/web/search?q=a%2Fb+c&count=4&text_decorations=false",
    );
    expect(init).toMatchObject({
      method: "GET",
      redirect: "error",
      headers: {
        accept: "application/json",
        "X-Subscription-Token": "brave-secret",
      },
    });
  });

  it.each([
    { query: "" },
    { query: "x".repeat(601) },
    { query: Array.from({ length: 76 }, () => "word").join(" ") },
    { query: "ok", max_results: 0 },
    { query: "ok", max_results: 11 },
    { query: "ok", max_results: 1.5 },
  ])("rejects invalid input %#", async (input) => {
    const fetchImpl = vi.fn<typeof fetch>();

    await expect(
      searchWeb(input, { provider: "exa" }, undefined, fetchImpl),
    ).rejects.toMatchObject({
      code: "INVALID_INPUT",
      message: "Invalid web search input.",
    });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it.each([
    [401, "AUTH_FAILED"],
    [403, "AUTH_FAILED"],
    [429, "RATE_LIMITED"],
    [500, "UPSTREAM_FAILED"],
  ])(
    "maps HTTP %i to %s without leaking response data",
    async (status, code) => {
      const fetchImpl = vi
        .fn<typeof fetch>()
        .mockResolvedValue(
          new Response("provider body with exa-secret", { status }),
        );

      const request = searchWeb(
        { query: "topic" },
        { provider: "exa", apiKey: "exa-secret" },
        undefined,
        fetchImpl,
      );

      await expect(request).rejects.toSatisfy(
        (error: unknown) =>
          errorCode(error) === code &&
          error instanceof Error &&
          !error.message.includes("exa-secret") &&
          !error.message.includes("provider body"),
      );
      expect(fetchImpl).toHaveBeenCalledTimes(1);
    },
  );

  it("rejects unsupported and malformed responses with typed errors", async () => {
    const unsupportedFetch = vi
      .fn<typeof fetch>()
      .mockResolvedValue(
        new Response("not json", { headers: { "content-type": "text/plain" } }),
      );
    const malformedFetch = vi
      .fn<typeof fetch>()
      .mockResolvedValue(
        new Response("{", { headers: { "content-type": "application/json" } }),
      );

    await expect(
      searchWeb(
        { query: "topic" },
        { provider: "exa", apiKey: "key" },
        undefined,
        unsupportedFetch,
      ),
    ).rejects.toMatchObject({ code: "UNSUPPORTED_CONTENT" });
    await expect(
      searchWeb(
        { query: "topic" },
        { provider: "exa", apiKey: "key" },
        undefined,
        malformedFetch,
      ),
    ).rejects.toMatchObject({ code: "INVALID_RESPONSE" });
  });

  it("rejects decoded responses larger than two MiB", async () => {
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(
      new Response("x".repeat(2 * 1024 * 1024 + 1), {
        headers: { "content-type": "application/json" },
      }),
    );

    await expect(
      searchWeb(
        { query: "topic" },
        { provider: "exa", apiKey: "key" },
        undefined,
        fetchImpl,
      ),
    ).rejects.toMatchObject({
      code: "INVALID_RESPONSE",
      message: "Web search provider response was too large.",
    });
  });

  it("preserves the caller abort reason", async () => {
    const controller = new AbortController();
    const reason = new Error("caller stopped");
    const fetchImpl = vi.fn<typeof fetch>().mockImplementation(
      async (_input, init) =>
        await new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener(
            "abort",
            () => {
              reject(init.signal?.reason as Error);
            },
            { once: true },
          );
        }),
    );
    const request = searchWeb(
      { query: "topic" },
      { provider: "exa" },
      controller.signal,
      fetchImpl,
    );

    controller.abort(reason);

    await expect(request).rejects.toBe(reason);
  });

  it("enforces one twenty-second deadline", async () => {
    vi.useFakeTimers();
    const fetchImpl = vi.fn<typeof fetch>().mockImplementation(
      async () =>
        await new Promise<Response>((resolve) => {
          void resolve;
        }),
    );
    const request = searchWeb(
      { query: "topic" },
      { provider: "exa" },
      undefined,
      fetchImpl,
    );
    const assertion = expect(request).rejects.toMatchObject({
      code: "TIMEOUT",
      message: "Web search timed out.",
    });

    await vi.advanceTimersByTimeAsync(20_000);

    await assertion;
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });
});
