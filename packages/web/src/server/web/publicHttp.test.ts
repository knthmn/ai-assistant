import type { LookupFunction } from "node:net";

import { Agent, Response } from "undici";
import { describe, expect, it, vi } from "vite-plus/test";

import { createPinnedLookup } from "@/server/net/publicDestination";
import { createPublicHttp } from "@/server/web/publicHttp";

function setup(
  overrides: Partial<Parameters<typeof createPublicHttp>[0]> = {},
) {
  const resolve = vi.fn(() =>
    Promise.resolve([{ address: "93.184.215.14", family: 4 }]),
  );
  const request = vi.fn<
    NonNullable<Parameters<typeof createPublicHttp>[0]["request"]>
  >(() =>
    Promise.resolve(
      new Response("page", { headers: { "content-type": "text/plain" } }),
    ),
  );
  const dispatchers: Agent[] = [];
  const lookups: LookupFunction[] = [];
  const fetchPage = createPublicHttp({
    origin: "http://localhost:3000",
    interfaceAddresses: () => ["127.0.0.1", "192.168.1.2"],
    resolve,
    request,
    createDispatcher: (pinned) => {
      lookups.push(pinned);
      const agent = new Agent({ connect: { lookup: pinned } });
      dispatchers.push(agent);
      return agent;
    },
    ...overrides,
  });
  return { fetchPage, resolve, request, dispatchers, lookups };
}

describe("public web transport", () => {
  it("pins one validated lookup and keeps hostname and safe request headers", async () => {
    const { fetchPage, resolve, request, dispatchers, lookups } = setup();
    const result = await fetchPage("https://example.com/docs#part");
    expect(result.url).toBe("https://example.com/docs");
    expect(Buffer.from(result.body).toString()).toBe("page");
    expect(result.inputTruncated).toBe(false);
    expect(resolve).toHaveBeenCalledTimes(1);
    const lookup = lookups[0];
    if (lookup === undefined) throw new Error("Missing pinned lookup");
    const callback = vi.fn();
    lookup("example.com", { all: true }, callback);
    expect(callback).toHaveBeenCalledWith(null, [
      { address: "93.184.215.14", family: 4 },
    ]);
    expect(resolve).toHaveBeenCalledTimes(1);
    expect(request.mock.calls[0]?.[0]).toEqual(
      new URL("https://example.com/docs"),
    );
    expect(request.mock.calls[0]?.[1]).toMatchObject({
      redirect: "manual",
      headers: { "User-Agent": "AI-Assistant/1.0" },
    });
    expect(request.mock.calls[0]?.[1].headers).not.toHaveProperty(
      "Authorization",
    );
    expect(request.mock.calls[0]?.[1].headers).not.toHaveProperty("Cookie");
    expect(dispatchers.every((dispatcher) => dispatcher.destroyed)).toBe(true);
  });

  it.each([
    "http://127.0.0.1",
    "http://0",
    "http://0x7f000001",
    "http://2130706433",
    "http://10.0.0.1",
    "http://172.31.1.2",
    "http://192.168.1.1",
    "http://169.254.169.254",
    "http://100.64.0.1",
    "http://224.0.0.1",
    "http://192.0.2.1",
    "http://198.18.0.1",
    "http://255.255.255.255",
    "http://[::1]",
    "http://[::]",
    "http://[::ffff:127.0.0.1]",
    "http://[fc00::1]",
    "http://[febf::1]",
    "http://[ff02::1]",
    "http://[2002:7f00:1::]",
    "http://[64:ff9b::7f00:1]",
    "http://[2001:db8::1]",
    "http://localhost.",
    "http://foo.localhost",
    "http://printer.local",
    "http://printer",
    "file:///etc/passwd",
    "ftp://example.com/file",
    "https://user:pass@example.com",
    "not a URL",
  ])("refuses %s before connecting", async (url) => {
    const { fetchPage, request } = setup();
    await expect(fetchPage(url)).rejects.toMatchObject({ code: "BLOCKED_URL" });
    expect(request).not.toHaveBeenCalled();
  });

  it.each(["93.184.215.14", "2606:4700:4700::1111", "::ffff:93.184.215.14"])(
    "allows public literal %s",
    async (address) => {
      const { fetchPage } = setup();
      const host = address.includes(":") ? `[${address}]` : address;
      await expect(fetchPage(`https://${host}/`)).resolves.toHaveProperty(
        "inputTruncated",
        false,
      );
    },
  );

  it.each([
    [],
    [{ address: "10.0.0.1", family: 4 }],
    [
      { address: "93.184.215.14", family: 4 },
      { address: "::1", family: 6 },
    ],
  ])("rejects empty or private DNS answer sets %#", async (...entries) => {
    const { fetchPage, request } = setup({
      resolve: () => Promise.resolve(entries),
    });
    await expect(fetchPage("https://example.com")).rejects.toMatchObject({
      code: "BLOCKED_URL",
    });
    expect(request).not.toHaveBeenCalled();
  });

  it("blocks the app's public hostname, alternate ports and local interface aliases", async () => {
    const { fetchPage, request } = setup({
      origin: "https://assistant.example.com",
      resolve: (host) =>
        Promise.resolve([
          {
            address:
              host === "assistant.example.com"
                ? "93.184.215.15"
                : "93.184.215.14",
            family: 4,
          },
        ]),
      interfaceAddresses: () => ["93.184.215.14"],
    });
    for (const url of [
      "http://assistant.example.com:9000",
      "https://93.184.215.14",
      "https://alias.example.com",
    ]) {
      await expect(fetchPage(url)).rejects.toMatchObject({
        code: "BLOCKED_URL",
      });
    }
    expect(request).not.toHaveBeenCalled();
  });

  it("allows other hosts on the same addresses as the app", async () => {
    const { fetchPage, request } = setup({
      origin: "https://assistant.example.com",
      resolve: () => Promise.resolve([{ address: "93.184.215.15", family: 4 }]),
    });
    await expect(
      fetchPage("https://shared.example.com"),
    ).resolves.toHaveProperty("url", "https://shared.example.com/");
    expect(request).toHaveBeenCalledTimes(1);
  });

  it.each([
    "http://127.0.0.1",
    "http://localhost:3000",
    "http://[::ffff:10.0.0.1]",
  ])("revalidates redirect to %s", async (target) => {
    const request = vi.fn(() =>
      Promise.resolve(
        new Response(null, { status: 302, headers: { location: target } }),
      ),
    );
    const { fetchPage, dispatchers } = setup({ request });
    await expect(fetchPage("https://example.com")).rejects.toMatchObject({
      code: "BLOCKED_URL",
    });
    expect(request).toHaveBeenCalledTimes(1);
    expect(dispatchers.every((dispatcher) => dispatcher.destroyed)).toBe(true);
  });

  it("checks DNS again on redirects and rejects private answers", async () => {
    const request = vi.fn(() =>
      Promise.resolve(
        new Response(null, {
          status: 302,
          headers: { location: "https://second.example.com" },
        }),
      ),
    );
    const { fetchPage } = setup({
      request,
      resolve: (host) =>
        Promise.resolve([
          {
            address: host.startsWith("second") ? "10.0.0.1" : "93.184.215.14",
            family: 4,
          },
        ]),
    });
    await expect(fetchPage("https://example.com")).rejects.toMatchObject({
      code: "BLOCKED_URL",
    });
    expect(request).toHaveBeenCalledTimes(1);
  });

  it("asks allowUrl about every hop", async () => {
    const request = vi.fn(() =>
      Promise.resolve(
        new Response(null, {
          status: 302,
          headers: { location: "https://example.com/forbidden" },
        }),
      ),
    );
    const { fetchPage } = setup({ request });
    const allowUrl = vi.fn((url: URL) => url.pathname !== "/forbidden");
    await expect(
      fetchPage("https://example.com/start", { allowUrl }),
    ).rejects.toMatchObject({ code: "BLOCKED_URL" });
    expect(allowUrl.mock.calls.map(([url]) => url.pathname)).toEqual([
      "/start",
      "/forbidden",
    ]);
    expect(request).toHaveBeenCalledTimes(1);
  });

  it("rejects a disallowed content type before it reads the body", async () => {
    const cancel = vi.fn();
    const { fetchPage } = setup({
      request: () =>
        Promise.resolve(
          new Response(
            new ReadableStream({
              pull: () => new Promise(() => undefined),
              cancel,
            }),
            { headers: { "content-type": "application/pdf" } },
          ),
        ),
    });
    await expect(
      fetchPage("https://example.com", {
        acceptContentType: (type) => type === "text/html",
      }),
    ).rejects.toMatchObject({ code: "UNSUPPORTED_CONTENT" });
    expect(cancel).toHaveBeenCalled();
  });

  it("rejects a body over the limit when asked to", async () => {
    const { fetchPage } = setup({
      request: () => Promise.resolve(new Response("x".repeat(2048))),
    });
    await expect(
      fetchPage("https://example.com", { maxBytes: 1024, oversize: "reject" }),
    ).rejects.toMatchObject({ code: "UNSUPPORTED_CONTENT" });
  });

  it("follows relative public redirects and returns the final URL", async () => {
    const request = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(null, { status: 301, headers: { location: "/docs" } }),
      )
      .mockResolvedValueOnce(new Response("done"));
    const { fetchPage, resolve, dispatchers } = setup({ request });
    await expect(fetchPage("https://example.com")).resolves.toHaveProperty(
      "url",
      "https://example.com/docs",
    );
    expect(resolve).toHaveBeenCalledTimes(2);
    expect(dispatchers).toHaveLength(2);
    expect(dispatchers.every((dispatcher) => dispatcher.destroyed)).toBe(true);
  });

  it("rejects redirect loops and excessive redirects", async () => {
    const loop = setup({
      request: () =>
        Promise.resolve(
          new Response(null, { status: 302, headers: { location: "/" } }),
        ),
    });
    await expect(loop.fetchPage("https://example.com")).rejects.toMatchObject({
      code: "UPSTREAM_FAILED",
    });
    let count = 0;
    const chain = setup({
      request: () =>
        Promise.resolve(
          new Response(null, {
            status: 302,
            headers: { location: `/${++count}` },
          }),
        ),
    });
    await expect(chain.fetchPage("https://example.com")).rejects.toMatchObject({
      code: "UPSTREAM_FAILED",
    });
    expect(count).toBe(6);
  });

  it("caps decoded bytes without trusting Content-Length", async () => {
    const { fetchPage } = setup({
      request: () =>
        Promise.resolve(
          new Response("x".repeat(3 * 1024 * 1024), {
            headers: { "content-length": "1" },
          }),
        ),
    });
    const result = await fetchPage("https://example.com");
    expect(result.body.byteLength).toBe(2 * 1024 * 1024);
    expect(result.inputTruncated).toBe(true);
  });

  it("preserves cancellation and closes the dispatcher", async () => {
    const controller = new AbortController();
    const { fetchPage, dispatchers } = setup({
      request: () => {
        controller.abort(new Error("caller stopped"));
        return Promise.reject(new Error("caller stopped"));
      },
    });
    await expect(
      fetchPage("https://example.com", { signal: controller.signal }),
    ).rejects.toThrow("caller stopped");
    expect(dispatchers.every((dispatcher) => dispatcher.destroyed)).toBe(true);
  });

  it("deadlines bound DNS, headers and body waits", async () => {
    vi.useFakeTimers();
    try {
      for (const stage of ["dns", "headers", "body"]) {
        const never = () => new Promise<never>(() => undefined);
        const { fetchPage } = setup({
          resolve:
            stage === "dns"
              ? never
              : () =>
                  Promise.resolve([{ address: "93.184.215.14", family: 4 }]),
          request:
            stage === "headers"
              ? never
              : () =>
                  Promise.resolve(
                    new Response(
                      stage === "body"
                        ? new ReadableStream({ pull: never })
                        : "ok",
                    ),
                  ),
          timeoutMs: 10,
        });
        const promise = fetchPage("https://example.com");
        const assertion = expect(promise).rejects.toMatchObject({
          code: "TIMEOUT",
        });
        await vi.advanceTimersByTimeAsync(20);
        await assertion;
      }
    } finally {
      vi.useRealTimers();
    }
  });

  it("sanitizes connection and status errors", async () => {
    const first = setup({
      request: () => Promise.reject(new Error("sensitive transport details")),
    });
    await expect(first.fetchPage("https://example.com")).rejects.toThrow(
      "The page could not be downloaded",
    );
    const second = setup({
      request: () =>
        Promise.resolve(
          new Response("secret upstream response", { status: 500 }),
        ),
    });
    await expect(second.fetchPage("https://example.com")).rejects.toThrow(
      "The web server did not return",
    );
  });
});

describe("pinned lookup", () => {
  it("returns only validated addresses for both lookup callback forms", () => {
    const entries = [
      { address: "93.184.215.14", family: 4 },
      { address: "2606:4700:4700::1111", family: 6 },
    ];
    const lookup = createPinnedLookup(entries);
    const first = vi.fn();
    const all = vi.fn();
    lookup("ignored.example", {}, first);
    lookup("ignored.example", { all: true }, all);
    expect(first).toHaveBeenCalledWith(null, "93.184.215.14", 4);
    expect(all).toHaveBeenCalledWith(null, entries);
  });
});
