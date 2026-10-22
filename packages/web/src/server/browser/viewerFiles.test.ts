// @vitest-environment node
import { mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { JSDOM } from "jsdom";
import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  it,
} from "vite-plus/test";

import { VIEWER_GUARD_FILE } from "@/definitions/browser.defn";
import { createFakeBrowserSandbox } from "@/server/browser/fakeBrowserSandbox";
import { viewerFileResponse } from "@/server/browser/viewerFiles";
import { VIEWER_CLIENT_DIR } from "@/server/sandbox/images";
import { useTestDependencies } from "@/server/testUtils";

describe("viewerFileResponse", () => {
  const sandbox = createFakeBrowserSandbox(() => undefined);
  const { getContainer, signedInHeaders } = useTestDependencies({ sandbox });
  let imageDir: string;

  beforeAll(async () => {
    imageDir = await realpath(
      await mkdtemp(join(tmpdir(), "ai-assistant-viewer-")),
    );
    await mkdir(join(imageDir, VIEWER_CLIENT_DIR, "assets"), {
      recursive: true,
    });
    await writeFile(
      join(imageDir, VIEWER_CLIENT_DIR, "assets", "ui.js"),
      "console.log(1)",
    );
    await writeFile(
      join(imageDir, VIEWER_CLIENT_DIR, "index.html"),
      '<html><head><title>KasmVNC</title><script type="module" src="./assets/ui.js"></script></head></html>',
    );
    await writeFile(
      join(imageDir, VIEWER_CLIENT_DIR, "vnc.html"),
      "<html><head></head></html>",
    );
  });

  afterAll(async () => {
    await rm(imageDir, { recursive: true, force: true });
  });

  afterEach(() => {
    sandbox.stop();
  });

  function respond(path: string, init: RequestInit = {}) {
    return viewerFileResponse({
      request: new Request(`https://test.local/api/browser/viewer/${path}`, {
        ...init,
      }),
      cradle: getContainer().cradle,
      path,
    });
  }

  it("requires a session", async () => {
    sandbox.start(imageDir);
    const response = await respond("assets/ui.js");
    expect(response.status).toBe(401);
  });

  it("serves client files with their content type and no caching", async () => {
    sandbox.start(imageDir);
    const response = await respond("assets/ui.js", {
      headers: signedInHeaders(),
    });

    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("text/javascript");
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(await response.text()).toBe("console.log(1)");

    const head = await respond("assets/ui.js", {
      method: "HEAD",
      headers: signedInHeaders(),
    });
    expect(head.status).toBe(200);
    expect(await head.text()).toBe("");
  });

  it("answers not found while the machine is stopped or for unknown files", async () => {
    const stopped = await respond("assets/ui.js", {
      headers: signedInHeaders(),
    });
    expect(stopped.status).toBe(404);

    sandbox.start(imageDir);
    const missing = await respond("assets/missing.js", {
      headers: signedInHeaders(),
    });
    expect(missing.status).toBe(404);
  });

  it("loads the host guard script before the client in the index page", async () => {
    sandbox.start(imageDir);
    const index = await respond("index.html", { headers: signedInHeaders() });

    expect(index.status).toBe(200);
    expect(index.headers.get("content-type")).toBe("text/html; charset=utf-8");
    expect(await index.text()).toBe(
      `<html><head><script src="./${VIEWER_GUARD_FILE}"></script><title>KasmVNC</title><script type="module" src="./assets/ui.js"></script></head></html>`,
    );

    const guard = await respond(VIEWER_GUARD_FILE, {
      headers: signedInHeaders(),
    });
    expect(guard.status).toBe(200);
    const script = await guard.text();
    expect(script).toContain("event.origin !== window.location.origin");
    expect(script).toContain("RTCPeerConnection");
  });

  it("serves the guard script without a running machine but no other HTML page", async () => {
    const guard = await respond(VIEWER_GUARD_FILE, {
      headers: signedInHeaders(),
    });
    expect(guard.status).toBe(200);

    sandbox.start(imageDir);
    const other = await respond("vnc.html", { headers: signedInHeaders() });
    expect(other.status).toBe(404);
  });

  it("drops cross-origin messages and removes WebRTC in the viewer page", async () => {
    const guard = await respond(VIEWER_GUARD_FILE, {
      headers: signedInHeaders(),
    });
    const dom = new JSDOM("<html><head></head></html>", {
      url: "https://test.local/api/browser/viewer/index.html",
      runScripts: "outside-only",
    });
    const window = dom.window as unknown as Window & {
      eval(code: string): unknown;
      RTCPeerConnection: unknown;
    };
    window.RTCPeerConnection = function RTCPeerConnection() {
      return undefined;
    };
    window.eval(await guard.text());
    const seen: string[] = [];
    window.addEventListener("message", (event) => {
      seen.push(String(event.data));
    });

    window.dispatchEvent(
      new dom.window.MessageEvent("message", {
        data: "foreign",
        origin: "https://evil.example",
        source: window,
      }),
    );
    window.dispatchEvent(
      new dom.window.MessageEvent("message", {
        data: "own",
        origin: "https://test.local",
        source: window,
      }),
    );

    const other = new JSDOM("", { url: "https://test.local/" });
    window.dispatchEvent(
      new dom.window.MessageEvent("message", {
        data: "other window",
        origin: "https://test.local",
        source: other.window as unknown as Window,
      }),
    );
    const handled: string[] = [];
    window.addEventListener("message", {
      handleEvent: (event: MessageEvent) => {
        handled.push(String(event.data));
      },
    });
    const assigned: string[] = [];
    window.onmessage = (event) => {
      assigned.push(String(event.data));
    };
    window.dispatchEvent(
      new dom.window.MessageEvent("message", {
        data: "foreign again",
        origin: "https://evil.example",
        source: window,
      }),
    );
    window.dispatchEvent(
      new dom.window.MessageEvent("message", {
        data: "own again",
        origin: "https://test.local",
        source: window,
      }),
    );

    expect(seen).toEqual(["own", "own again"]);
    expect(handled).toEqual(["own again"]);
    expect(assigned).toEqual([]);
    expect(window.RTCPeerConnection).toBeUndefined();
    other.window.close();
    dom.window.close();
  });
});
