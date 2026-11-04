// @vitest-environment node
import { mkdtemp, readdir, rm } from "node:fs/promises";
import type { LookupFunction } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";

import sharp from "sharp";
import { Agent, Response } from "undici";
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vite-plus/test";

import {
  fetchPreview,
  LINK_PREVIEW_HTML_MAX_BYTES,
  LINK_PREVIEW_TIMEOUT_MS,
} from "@/server/linkPreviews/fetchPreview";
import { PREVIEW_IMAGE_MAX_BYTES } from "@/server/linkPreviews/previewImage";
import { createPublicHttp } from "@/server/web/publicHttp";

const PUBLIC = { address: "93.184.215.14", family: 4 };

type Route = () => Response | Promise<Response>;

function html(head: string) {
  return new Response(`<!doctype html><html><head>${head}</head></html>`, {
    headers: { "content-type": "text/html; charset=utf-8" },
  });
}

describe("fetchPreview", () => {
  let dir: string;
  let routes: Map<string, Route>;
  let resolve: ReturnType<
    typeof vi.fn<
      (host: string) => Promise<{ address: string; family: number }[]>
    >
  >;
  let request: ReturnType<
    typeof vi.fn<NonNullable<Parameters<typeof createPublicHttp>[0]["request"]>>
  >;
  let lookups: LookupFunction[];

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "link-preview-fetch-"));
    routes = new Map();
    lookups = [];
    resolve = vi.fn(() => Promise.resolve([PUBLIC]));
    request = vi.fn((url: URL) => {
      const route = routes.get(url.href);
      return Promise.resolve(
        route === undefined
          ? new Response("missing", { status: 404 })
          : route(),
      );
    });
  });

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  function run(url: string, timeoutMs = LINK_PREVIEW_TIMEOUT_MS) {
    return runWith(url, timeoutMs, LINK_PREVIEW_TIMEOUT_MS);
  }

  function runWith(url: string, timeoutMs: number, clientTimeoutMs: number) {
    const http = createPublicHttp({
      origin: "https://assistant.example.com",
      interfaceAddresses: () => ["127.0.0.1"],
      resolve,
      request,
      createDispatcher: (pinned) => {
        lookups.push(pinned);
        return new Agent({ connect: { lookup: pinned } });
      },
      timeoutMs: clientTimeoutMs,
    });
    return fetchPreview({
      http,
      url,
      appOrigin: "https://assistant.example.com",
      imagePath: join(dir, "preview.webp"),
      signal: new AbortController().signal,
      timeoutMs,
    });
  }

  it("reads the page head and stores the image", async () => {
    const image = await sharp({
      create: { width: 800, height: 400, channels: 3, background: "#208040" },
    })
      .png()
      .toBuffer();
    routes.set("https://example.com/post", () =>
      html(`<meta property="og:title" content="Post">
        <meta property="og:site_name" content="Example">
        <meta property="og:image" content="/card.png">`),
    );
    routes.set(
      "https://example.com/card.png",
      () =>
        new Response(new Uint8Array(image), {
          headers: { "content-type": "image/png" },
        }),
    );

    expect(await run("https://example.com/post")).toEqual({
      status: "ready",
      title: "Post",
      description: "",
      siteName: "Example",
      image: { width: 800, height: 400 },
    });
    expect(await readdir(dir)).toEqual(["preview.webp"]);
    const headers = request.mock.calls[0]?.[1].headers;
    expect(headers).toMatchObject({ Accept: "text/html" });
    expect(headers?.["User-Agent"]).toMatch(/^AI-Assistant\/.+link preview/u);
  });

  it.each(["http://127.0.0.1/", "http://10.0.0.8/admin", "http://localhost/"])(
    "does not connect to the private address %s",
    async (url) => {
      expect(await run(url)).toMatchObject({ status: "none" });
      expect(request).not.toHaveBeenCalled();
    },
  );

  it("checks every redirect and stops at a private address", async () => {
    routes.set(
      "https://example.com/go",
      () =>
        new Response(null, {
          status: 302,
          headers: { location: "http://169.254.169.254/latest/meta-data" },
        }),
    );
    expect(await run("https://example.com/go")).toMatchObject({
      status: "none",
    });
    expect(request).toHaveBeenCalledTimes(1);
  });

  it("applies the skip rules to every redirect", async () => {
    routes.set(
      "https://short.example.com/x",
      () =>
        new Response(null, {
          status: 302,
          headers: {
            location: "https://shop.example.com/newsletter/unsubscribe?u=1",
          },
        }),
    );
    expect(await run("https://short.example.com/x")).toMatchObject({
      status: "none",
    });
    expect(request).toHaveBeenCalledTimes(1);
  });

  it("does not connect to an image on a private address or behind a redirect to one", async () => {
    resolve.mockImplementation((host) =>
      Promise.resolve([
        host === "intranet.example.com"
          ? { address: "192.168.1.10", family: 4 }
          : PUBLIC,
      ]),
    );
    routes.set("https://example.com/a", () =>
      html(
        '<meta property="og:title" content="A"><meta property="og:image" content="https://intranet.example.com/x.png">',
      ),
    );
    routes.set("https://example.com/b", () =>
      html(
        '<meta property="og:title" content="B"><meta property="og:image" content="/img">',
      ),
    );
    routes.set(
      "https://example.com/img",
      () =>
        new Response(null, {
          status: 302,
          headers: { location: "http://127.0.0.1:9000/x.png" },
        }),
    );
    expect(await run("https://example.com/a")).toMatchObject({
      status: "ready",
      image: null,
    });
    expect(await run("https://example.com/b")).toMatchObject({
      status: "ready",
      image: null,
    });
    expect(request.mock.calls.map(([url]) => url.href)).toEqual([
      "https://example.com/a",
      "https://example.com/b",
      "https://example.com/img",
    ]);
  });

  it("does not decode an SVG sent as a PNG", async () => {
    routes.set("https://example.com/svg", () =>
      html(
        '<meta property="og:title" content="S"><meta property="og:image" content="/card.png">',
      ),
    );
    routes.set(
      "https://example.com/card.png",
      () =>
        new Response(
          '<svg xmlns="http://www.w3.org/2000/svg" width="640" height="320"/>',
          { headers: { "content-type": "image/png" } },
        ),
    );
    expect(await run("https://example.com/svg")).toMatchObject({
      status: "ready",
      image: null,
    });
    expect(await readdir(dir)).toEqual([]);
  });

  it("shares one time limit between the page and its image", async () => {
    routes.set("https://example.com/slow-image", () =>
      html(
        '<meta property="og:title" content="Slow"><meta property="og:image" content="/slow.png">',
      ),
    );
    routes.set(
      "https://example.com/slow.png",
      () => new Promise(() => undefined),
    );
    expect(await runWith("https://example.com/slow-image", 50, 60_000)).toEqual(
      {
        status: "ready",
        title: "Slow",
        description: "",
        siteName: "",
        image: null,
      },
    );
  });

  it("follows public redirects and resolves the image against the final URL", async () => {
    routes.set(
      "http://example.com/old",
      () =>
        new Response(null, {
          status: 301,
          headers: { location: "https://www.example.com/new/" },
        }),
    );
    routes.set("https://www.example.com/new/", () =>
      html(
        '<meta property="og:title" content="New"><meta property="og:image" content="card.svg">',
      ),
    );
    routes.set(
      "https://www.example.com/new/card.svg",
      () =>
        new Response(
          '<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64"/>',
          { headers: { "content-type": "image/svg+xml" } },
        ),
    );
    expect(await run("http://example.com/old")).toMatchObject({
      status: "ready",
      title: "New",
      image: null,
    });
    expect(request.mock.calls.map(([url]) => url.href)).toEqual([
      "http://example.com/old",
      "https://www.example.com/new/",
      "https://www.example.com/new/card.svg",
    ]);
    expect(await readdir(dir)).toEqual([]);
  });

  it("pins the connection to the checked address against DNS rebinding", async () => {
    resolve
      .mockResolvedValueOnce([PUBLIC])
      .mockResolvedValue([{ address: "127.0.0.1", family: 4 }]);
    routes.set("https://rebind.example.com/", () =>
      html('<meta property="og:title" content="Pinned">'),
    );
    expect(await run("https://rebind.example.com/")).toMatchObject({
      status: "ready",
    });
    expect(resolve).toHaveBeenCalledTimes(1);
    const callback = vi.fn();
    lookups[0]?.("rebind.example.com", {}, callback);
    expect(callback).toHaveBeenCalledWith(null, PUBLIC.address, 4);
  });

  it("reads at most 512 KiB of HTML", async () => {
    const padding = " ".repeat(LINK_PREVIEW_HTML_MAX_BYTES);
    routes.set("https://example.com/big", () =>
      html(`${padding}<meta property="og:title" content="Too late">`),
    );
    routes.set("https://example.com/small", () =>
      html(`<meta property="og:title" content="Early">${padding}`),
    );
    expect(await run("https://example.com/big")).toMatchObject({
      status: "none",
    });
    expect(await run("https://example.com/small")).toMatchObject({
      status: "ready",
      title: "Early",
    });
  });

  it("skips pages that are not HTML without reading them", async () => {
    const cancel = vi.fn();
    const body = new ReadableStream({
      pull: () => new Promise<void>(() => undefined),
      cancel,
    });
    routes.set(
      "https://example.com/file.pdf",
      () =>
        new Response(body, { headers: { "content-type": "application/pdf" } }),
    );
    expect(await run("https://example.com/file.pdf")).toMatchObject({
      status: "none",
    });
    expect(cancel).toHaveBeenCalled();
  });

  it("drops an image larger than 5 MiB", async () => {
    routes.set("https://example.com/huge", () =>
      html(
        '<meta property="og:title" content="Huge"><meta property="og:image" content="/huge.png">',
      ),
    );
    routes.set(
      "https://example.com/huge.png",
      () =>
        new Response(new Uint8Array(PREVIEW_IMAGE_MAX_BYTES + 1), {
          headers: { "content-type": "image/png" },
        }),
    );
    expect(await run("https://example.com/huge")).toMatchObject({
      status: "ready",
      image: null,
    });
  });

  it("fails when the time limit ends", async () => {
    expect(LINK_PREVIEW_TIMEOUT_MS).toBe(5_000);
    routes.set("https://slow.example.com/", () => new Promise(() => undefined));
    expect(await runWith("https://slow.example.com/", 20, 20)).toMatchObject({
      status: "failed",
    });
    expect(
      await runWith("https://slow.example.com/", 20, 60_000),
    ).toMatchObject({ status: "failed" });
  });

  it("fails on server errors so the fetch can retry", async () => {
    routes.set(
      "https://example.com/down",
      () => new Response("down", { status: 503 }),
    );
    expect(await run("https://example.com/down")).toMatchObject({
      status: "failed",
    });
  });
});
