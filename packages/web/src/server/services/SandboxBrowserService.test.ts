// @vitest-environment node
import {
  mkdir,
  mkdtemp,
  realpath,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises";
import { createServer, type Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { call } from "@orpc/server";
import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  it,
  vi,
} from "vite-plus/test";

import {
  createFakeBrowserSandbox,
  listen,
} from "@/server/browser/fakeBrowserSandbox";
import { browserRouter } from "@/server/endpoints/browser.router";
import { VIEWER_CLIENT_DIR } from "@/server/sandbox/images";
import { useTestDependencies } from "@/server/testUtils";

describe("SandboxBrowserService", () => {
  let ingress: { host: string; port: number } | undefined;
  let answer: "kasm" | "other" = "kasm";
  const sandbox = createFakeBrowserSandbox(() => ingress);
  const { getContainer, signedInHeaders } = useTestDependencies({ sandbox });
  let upstream: Server;
  let root: string;
  let imageDir: string;

  beforeAll(async () => {
    upstream = createServer((request, response) => {
      const expected = `Basic ${Buffer.from(`viewer:${sandbox.viewerSecret ?? ""}`).toString("base64")}`;
      if (answer === "other") {
        response.statusCode = 502;
      } else if (request.headers.authorization !== expected) {
        response.setHeader("www-authenticate", 'Basic realm="Websockify"');
        response.statusCode = 401;
      } else {
        response.setHeader("server", "KasmVNC/4.0");
        response.statusCode = 404;
      }
      response.end();
    });
    ingress = await listen(upstream);
    root = await realpath(
      await mkdtemp(join(tmpdir(), "ai-assistant-browser-")),
    );
    imageDir = join(root, "image");
    const client = join(imageDir, VIEWER_CLIENT_DIR);
    await mkdir(join(client, "assets"), { recursive: true });
    await writeFile(join(client, "index.html"), "<html></html>");
    await writeFile(join(client, "assets", "ui.js"), "console.log(1)");
    await writeFile(join(imageDir, "manifest.json"), "{}");
    await writeFile(join(root, "outside.txt"), "secret");
    await symlink(join(root, "outside.txt"), join(client, "link.txt"));
  });

  afterAll(async () => {
    upstream.close();
    await rm(root, { recursive: true, force: true });
  });

  afterEach(() => {
    sandbox.stop();
    answer = "kasm";
    sandbox.viewerSecret = "fakeviewersecret0123";
    sandbox.commands.length = 0;
    globalThis.sandboxBrowserStates = undefined;
  });

  function status() {
    return call(browserRouter.status, undefined, {
      context: { headers: signedInHeaders(), cradle: getContainer().cradle },
    });
  }

  it("reports a stopped machine as not running without booting it", async () => {
    await expect(status()).resolves.toEqual({ running: false });
  });

  it("reports the browser as running only when the viewer server answers", async () => {
    sandbox.start(imageDir);
    answer = "other";
    await expect(status()).resolves.toEqual({ running: false });

    answer = "kasm";
    await expect(status()).resolves.toEqual({ running: true });
  });

  it("does not run guest commands while nothing answers on the viewer port", async () => {
    sandbox.start(imageDir);
    answer = "other";

    await expect(status()).resolves.toEqual({ running: false });
    await expect(status()).resolves.toEqual({ running: false });
    expect(sandbox.commands).toEqual([]);
  });

  it("reads the viewer password again when the cached one is refused", async () => {
    sandbox.start(imageDir);
    await expect(status()).resolves.toEqual({ running: true });
    const reads = () =>
      sandbox.commands.filter((command) => command.includes("viewer-secret"))
        .length;
    const before = reads();

    await expect(status()).resolves.toEqual({ running: true });
    expect(reads()).toBe(before);

    sandbox.viewerSecret = "rotatedviewersecret01";
    await expect(status()).resolves.toEqual({ running: true });
    expect(reads()).toBe(before + 1);
  });

  it("rides out short probe failures and open viewers", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      sandbox.start(imageDir);
      await expect(status()).resolves.toEqual({ running: true });

      answer = "other";
      vi.setSystemTime(Date.now() + 10_000);
      await expect(status()).resolves.toEqual({ running: true });

      vi.setSystemTime(Date.now() + 10_000);
      await expect(status()).resolves.toEqual({ running: false });

      const release = getContainer().cradle.browser.openViewer(() => undefined);
      await expect(status()).resolves.toEqual({ running: true });
      release();
      await expect(status()).resolves.toEqual({ running: false });
    } finally {
      vi.useRealTimers();
    }
  });

  it("rejects signed-out status requests", async () => {
    await expect(
      call(browserRouter.status, undefined, {
        context: { headers: new Headers(), cradle: getContainer().cradle },
      }),
    ).rejects.toMatchObject({ code: "UNAUTHORIZED" });
  });

  it("serves only regular files inside the client directory", async () => {
    const { browser } = getContainer().cradle;
    const client = join(imageDir, VIEWER_CLIENT_DIR);

    await expect(browser.clientFile("index.html")).resolves.toBeUndefined();

    sandbox.start(imageDir);
    await expect(browser.clientFile("")).resolves.toBe(
      join(client, "index.html"),
    );
    await expect(browser.clientFile("assets/ui.js")).resolves.toBe(
      join(client, "assets", "ui.js"),
    );
    for (const path of [
      "../manifest.json",
      "assets/../../manifest.json",
      "assets",
      "link.txt",
      "missing.js",
      "assets\\..\\..\\manifest.json",
    ]) {
      await expect(browser.clientFile(path), path).resolves.toBeUndefined();
    }
  });
});
