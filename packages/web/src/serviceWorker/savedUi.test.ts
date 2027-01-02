// @vitest-environment node

import { readFile } from "node:fs/promises";
import { runInNewContext } from "node:vm";

import { beforeEach, describe, expect, it, vi } from "vite-plus/test";

const ORIGIN = "https://assistant.example.com";
const source = await readFile(new URL("./sw.js", import.meta.url), "utf8");

class FakeCache {
  readonly entries = new Map<string, Response>();

  match(key: string | { url: string }) {
    return Promise.resolve(this.entries.get(pathOf(key))?.clone());
  }

  put(key: string, response: Response) {
    this.entries.set(key, response);
    return Promise.resolve();
  }
}

class FakeCaches {
  readonly all = new Map<string, FakeCache>();

  open(name: string) {
    const cache = this.all.get(name) ?? new FakeCache();
    this.all.set(name, cache);
    return Promise.resolve(cache);
  }

  async match(key: string | { url: string }, options?: { cacheName?: string }) {
    for (const [name, cache] of this.all) {
      if (options?.cacheName !== undefined && options.cacheName !== name) {
        continue;
      }
      const response = await cache.match(key);
      if (response !== undefined) return response;
    }
    return undefined;
  }

  keys() {
    return Promise.resolve([...this.all.keys()]);
  }

  delete(name: string) {
    return Promise.resolve(this.all.delete(name));
  }
}

function pathOf(key: string | { url: string }) {
  return typeof key === "string" ? key : new URL(key.url).pathname;
}

let caches: FakeCaches;
let online: boolean;
let server: { build: string; files: string[] };
const fetchMock = vi.fn(
  (key: string | { url: string }, _init?: RequestInit) => {
    const path = pathOf(key);
    if (!online) return Promise.reject(new TypeError("Failed to fetch"));
    if (path.startsWith("/assets/") && !server.files.includes(path)) {
      return Promise.resolve(new Response("", { status: 404 }));
    }
    return Promise.resolve(
      new Response(`${server.build} ${path}`, {
        headers: { "X-UI-Build": server.build },
      }),
    );
  },
);

function deploy(build: string, files: string[]) {
  server = { build, files };
  const handlers = new Map<string, (event: unknown) => void>();
  const registration: { active: object | null } = { active: null };
  const scope = {
    registration,
    location: { origin: ORIGIN },
    skipWaiting: vi.fn(),
    addEventListener: (name: string, handler: (event: unknown) => void) => {
      handlers.set(name, handler);
    },
  };
  runInNewContext(
    source.replace(
      "const UI = null;",
      () => `const UI = ${JSON.stringify(server)};`,
    ),
    { self: scope, caches, fetch: fetchMock, URL },
  );

  async function dispatch(name: string, event: object) {
    const work: Promise<unknown>[] = [];
    handlers.get(name)?.({
      ...event,
      waitUntil: (value: Promise<unknown>) => work.push(value),
    });
    await Promise.all(work);
  }

  async function load(
    path: string,
    request: { mode?: string; destination?: string; method?: string } = {},
  ) {
    let answer: Promise<Response> | undefined;
    handlers.get("fetch")?.({
      request: {
        url: `${ORIGIN}${path}`,
        method: "GET",
        mode: "navigate",
        destination: "document",
        ...request,
      },
      respondWith: (value: Promise<Response>) => {
        answer = value;
      },
    });
    return answer === undefined ? "server" : (await answer).text();
  }

  return {
    load,
    save: () => dispatch("message", { data: { type: "saveUi" } }),
    update: async () => {
      registration.active = {};
      await dispatch("install", {});
      await dispatch("activate", {});
    },
  };
}

describe("saved UI", () => {
  beforeEach(() => {
    caches = new FakeCaches();
    online = true;
    fetchMock.mockClear();
  });

  it("opens every app page and its files without the server", async () => {
    const worker = deploy("one", ["/assets/a.js", "/assets/b.css"]);
    await worker.save();
    online = false;

    await expect(worker.load("/")).resolves.toBe("one /");
    await expect(worker.load("/threads/1")).resolves.toBe("one /");
    await expect(
      worker.load("/assets/b.css", { mode: "cors", destination: "style" }),
    ).resolves.toBe("one /assets/b.css");
  });

  it("saves the page without the cookies of the user", async () => {
    await deploy("one", []).save();

    expect(fetchMock).toHaveBeenCalledWith("/", {
      credentials: "omit",
      cache: "no-store",
    });
  });

  it.each([
    ["/api/files/1", {}],
    ["/api/browser/viewer/", {}],
    ["/oauth/callback", {}],
    ["/manifest.webmanifest", {}],
    ["/api/rpc/auth/status", { mode: "cors", destination: "" }],
    ["/", { method: "POST" }],
    ["/", { destination: "iframe" }],
  ])("leaves %s %o to the server", async (path, request) => {
    const worker = deploy("one", []);
    await worker.save();

    await expect(worker.load(path, request)).resolves.toBe("server");
  });

  it("downloads only the files that changed", async () => {
    await deploy("one", ["/assets/same.js", "/assets/old.js"]).save();
    fetchMock.mockClear();

    await deploy("two", ["/assets/same.js", "/assets/new.js"]).update();

    expect(fetchMock.mock.calls.map(([key]) => pathOf(key))).toEqual([
      "/assets/new.js",
      "/",
    ]);
  });

  it("keeps the old UI when an update stops, then finishes it", async () => {
    const old = deploy("one", ["/assets/old.js"]);
    await old.save();
    const update = deploy("two", ["/assets/new.js"]);
    online = false;

    await expect(update.update()).rejects.toThrow("Failed to fetch");
    await expect(old.load("/")).resolves.toBe("one /");
    await expect(old.load("/assets/old.js")).resolves.toBe(
      "one /assets/old.js",
    );

    online = true;
    await update.update();
    online = false;
    await expect(update.load("/")).resolves.toBe("two /");
  });

  it("does not mix a page with the files of another build", async () => {
    const worker = deploy("one", []);
    server = { build: "two", files: [] };

    await worker.save();

    expect((await caches.open("ui-one")).entries.has("/")).toBe(false);
  });

  it("keeps the last complete UI for open pages and deletes the others", async () => {
    await deploy("one", ["/assets/one.js"]).save();
    await deploy("two", ["/assets/two.js"]).update();
    await caches.open("ui-stopped");
    await caches.open("other");

    await deploy("three", ["/assets/three.js"]).update();

    await expect(caches.keys()).resolves.toEqual([
      "ui-two",
      "other",
      "ui-three",
    ]);
  });
});
