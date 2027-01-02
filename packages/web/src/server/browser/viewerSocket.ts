import type { Hooks, Peer } from "crossws";
import { WebSocket } from "undici";

import { MAX_VIEWER_MESSAGE_BYTES } from "@/definitions/browser.defn";
import { readSessionToken } from "@/server/auth/sessionCookie";
import type { Cradle } from "@/server/cradle";
import { resolveSession } from "@/server/endpoints/procedure";
import { createAppHostCheck } from "@/server/net/appHost";

const MAX_QUEUED_BYTES = 4 * 1024 * 1024;
export const SESSION_CHECK_MS = 60_000;
const SUBPROTOCOL = "binary";

type Connection = {
  upstream: WebSocket | undefined;
  queue: Uint8Array[];
  queuedBytes: number;
  release: () => void;
  sessionTimer: ReturnType<typeof setInterval>;
};

export function createViewerSocketHooks(options: {
  cradle: () => Cradle;
  appOrigin: string;
  sessionCheckMs?: number;
}): Partial<Hooks> {
  const connections = new WeakMap<Peer, Connection>();
  const isAppHost = createAppHostCheck(options.appOrigin);

  function finish(peer: Peer) {
    const connection = connections.get(peer);
    if (connection === undefined) return;
    connections.delete(peer);
    clearInterval(connection.sessionTimer);
    connection.release();
    const upstream = connection.upstream;
    if (
      upstream !== undefined &&
      (upstream.readyState === WebSocket.OPEN ||
        upstream.readyState === WebSocket.CONNECTING)
    ) {
      upstream.close();
    }
  }

  function end(peer: Peer, code: number, reason: string) {
    if (!connections.has(peer)) return;
    peer.close(code, reason);
    finish(peer);
  }

  function connectUpstream(
    peer: Peer,
    connection: Connection,
    target: { url: string; headers: Record<string, string> },
  ) {
    const upstream = new WebSocket(target.url, {
      protocols: [SUBPROTOCOL],
      headers: target.headers,
    });
    upstream.binaryType = "arraybuffer";
    connection.upstream = upstream;

    upstream.addEventListener("open", () => {
      for (const data of connection.queue) upstream.send(data);
      connection.queue = [];
      connection.queuedBytes = 0;
    });
    upstream.addEventListener("message", (event) => {
      peer.send(event.data);
    });
    upstream.addEventListener("close", () => {
      end(peer, 1011, "The browser connection closed");
    });
    upstream.addEventListener("error", () => {
      if (connections.has(peer)) {
        options.cradle().logger.warn("The browser viewer connection failed");
      }
    });
  }

  return {
    upgrade(request) {
      const cradle = options.cradle();
      if (
        !isAppHost(request) ||
        request.headers.get("origin") !== options.appOrigin
      ) {
        return new Response("Forbidden", { status: 403 });
      }
      if (resolveSession({ headers: request.headers, cradle }) === null) {
        return new Response("Unauthorized", { status: 401 });
      }
      if (!cradle.browser.isAvailable()) {
        return new Response("The browser is not running", { status: 503 });
      }
      const offered = (request.headers.get("sec-websocket-protocol") ?? "")
        .split(",")
        .map((protocol) => protocol.trim());
      return offered.includes(SUBPROTOCOL) ? { protocol: SUBPROTOCOL } : {};
    },

    open(peer) {
      const cradle = options.cradle();
      const token = readSessionToken(peer.request.headers, cradle.appOrigin);
      const connection: Connection = {
        upstream: undefined,
        queue: [],
        queuedBytes: 0,
        release: cradle.browser.openViewer(() => {
          end(peer, 1001, "The browser stopped");
        }),
        sessionTimer: setInterval(() => {
          if (token === null || !options.cradle().auth.hasSession(token)) {
            end(peer, 1008, "The session ended");
          }
        }, options.sessionCheckMs ?? SESSION_CHECK_MS),
      };
      connections.set(peer, connection);

      cradle.browser.viewerTarget().then(
        (target) => {
          if (!connections.has(peer)) return;
          if (target === undefined) {
            end(peer, 1013, "The browser is not running");
            return;
          }
          connectUpstream(peer, connection, target);
        },
        (error: unknown) => {
          cradle.logger.warn(
            { err: error },
            "Could not connect the browser viewer",
          );
          end(peer, 1011, "The browser is not reachable");
        },
      );
    },

    message(peer, message) {
      const connection = connections.get(peer);
      if (connection === undefined) return;
      const data = message.uint8Array();
      if (data.byteLength > MAX_VIEWER_MESSAGE_BYTES) {
        end(peer, 1009, "Message too large");
        return;
      }
      if (connection.upstream?.readyState === WebSocket.OPEN) {
        connection.upstream.send(data);
        return;
      }
      connection.queuedBytes += data.byteLength;
      if (connection.queuedBytes > MAX_QUEUED_BYTES) {
        end(peer, 1013, "The browser is not ready");
        return;
      }
      connection.queue.push(data);
    },

    close(peer) {
      finish(peer);
    },

    error(peer) {
      finish(peer);
    },
  };
}
