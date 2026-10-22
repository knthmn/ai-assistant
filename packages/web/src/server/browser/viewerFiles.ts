import { readFile } from "node:fs/promises";
import { basename } from "node:path";

import { lookup } from "mime-types";

import { VIEWER_GUARD_FILE } from "@/definitions/browser.defn";
import type { Cradle } from "@/server/cradle";
import { resolveSession } from "@/server/endpoints/procedure";

export const VIEWER_CONTENT_SECURITY_POLICY = [
  "default-src 'none'",
  "script-src 'self' 'wasm-unsafe-eval'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "font-src 'self' data:",
  "media-src 'self' data:",
  "connect-src 'self' data:",
  "worker-src 'self' blob:",
  "base-uri 'none'",
  "form-action 'none'",
  "frame-ancestors 'self'",
].join("; ");

const VIEWER_GUARD_SCRIPT = `(() => {
  const listen = window.addEventListener.bind(window);
  window.addEventListener = (type, listener, options) => {
    if (type !== "message" || listener === null || listener === undefined) {
      listen(type, listener, options);
      return;
    }
    listen(
      type,
      (event) => {
        if (
          event.origin !== window.location.origin ||
          (event.source !== window.parent && event.source !== window)
        ) {
          return;
        }
        if (typeof listener === "function") listener.call(window, event);
        else listener.handleEvent(event);
      },
      options,
    );
  };
  Object.defineProperty(window, "onmessage", {
    configurable: false,
    get: () => null,
    set: () => undefined,
  });
  for (const name of [
    "RTCPeerConnection",
    "webkitRTCPeerConnection",
    "RTCSessionDescription",
    "RTCIceCandidate",
  ]) {
    try {
      Object.defineProperty(window, name, {
        configurable: false,
        writable: false,
        value: undefined,
      });
    } catch {
      window[name] = undefined;
    }
  }
})();
`;

const GUARD_TAG = `<script src="./${VIEWER_GUARD_FILE}"></script>`;

function withGuard(html: string): string | undefined {
  const head = /<head(\s[^>]*)?>/i.exec(html);
  if (head === null) return undefined;
  const end = head.index + head[0].length;
  return `${html.slice(0, end)}${GUARD_TAG}${html.slice(end)}`;
}

async function viewerFileBody(
  cradle: Cradle,
  path: string,
): Promise<{ body: Buffer<ArrayBuffer>; type: string } | undefined> {
  if (path === VIEWER_GUARD_FILE) {
    return {
      body: Buffer.from(VIEWER_GUARD_SCRIPT),
      type: "text/javascript; charset=utf-8",
    };
  }
  const file = await cradle.browser.clientFile(path);
  if (file === undefined) return undefined;
  const type = lookup(file) || "application/octet-stream";
  if (type !== "text/html") {
    return { body: await readFile(file), type };
  }
  if (basename(file) !== "index.html") return undefined;
  const html = withGuard(await readFile(file, "utf8"));
  return html === undefined
    ? undefined
    : { body: Buffer.from(html), type: "text/html; charset=utf-8" };
}

export async function viewerFileResponse({
  request,
  cradle,
  path,
}: {
  request: Request;
  cradle: Cradle;
  path: string;
}): Promise<Response> {
  const headers = new Headers({ "Cache-Control": "no-store" });
  const session = resolveSession({
    headers: request.headers,
    cradle,
    resHeaders: headers,
  });
  if (session === null) {
    return new Response("Unauthorized", { status: 401, headers });
  }
  const file = await viewerFileBody(cradle, path);
  if (file === undefined) {
    return new Response("Not found", { status: 404, headers });
  }
  headers.set("Content-Type", file.type);
  headers.set("Content-Length", String(file.body.byteLength));
  return new Response(request.method === "HEAD" ? null : file.body, {
    status: 200,
    headers,
  });
}
