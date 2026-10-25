// @vitest-environment node
import { request as httpRequest, type Server } from "node:http";

import type { Peer } from "crossws";
import { WebSocket } from "undici";
import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  it,
} from "vite-plus/test";

import {
  MAX_VIEWER_MESSAGE_BYTES,
  VIEWER_SOCKET_PATH,
} from "@/definitions/browser.defn";
import { revokeAll } from "@/server/auth/tokens";
import {
  createFakeBrowserSandbox,
  listen,
  webSocketServer,
} from "@/server/browser/fakeBrowserSandbox";
import { createViewerSocketHooks } from "@/server/browser/viewerSocket";
import { BROWSER_VIEWER_CLOSED } from "@/server/sandbox/browserDesktop";
import { useTestDependencies } from "@/server/testUtils";

const APP_ORIGIN = "http://127.0.0.1";

type Upstream = {
  origin: string | null;
  protocol: string | null;
  authorization: string | null;
  cookie: string | null;
};

describe("viewer socket", () => {
  let upstreamAddress: { host: string; port: number } | undefined;
  const sandbox = createFakeBrowserSandbox(() => upstreamAddress);
  const { getContainer, signedInHeaders } = useTestDependencies({ sandbox });
  const upstreams: Upstream[] = [];
  const received: string[] = [];
  let upstreamPeers: Peer[] = [];
  let upgradeGate: Promise<void> | undefined;
  let upstream: Server;
  let relay: Server;
  let relayUrl: string;

  beforeAll(async () => {
    upstream = webSocketServer({
      async upgrade(request) {
        await upgradeGate;
        upstreams.push({
          origin: request.headers.get("origin"),
          protocol: request.headers.get("sec-websocket-protocol"),
          authorization: request.headers.get("authorization"),
          cookie: request.headers.get("cookie"),
        });
        return { protocol: "binary" };
      },
      open(peer) {
        upstreamPeers.push(peer);
        peer.send(new TextEncoder().encode("RFB 003.008\n"));
      },
      message(peer, message) {
        received.push(message.text());
        peer.send(new TextEncoder().encode(`echo:${message.text()}`));
      },
    });
    upstreamAddress = await listen(upstream);
    relay = webSocketServer(
      createViewerSocketHooks({
        cradle: () => getContainer().cradle,
        appOrigin: APP_ORIGIN,
        sessionCheckMs: 20,
      }),
    );
    const address = await listen(relay);
    relayUrl = `ws://${address.host}:${String(address.port)}${VIEWER_SOCKET_PATH}`;
  });

  afterAll(() => {
    upstream.closeAllConnections();
    relay.closeAllConnections();
    upstream.close();
    relay.close();
  });

  afterEach(() => {
    sandbox.stop();
    sandbox.viewerSecret = "fakeviewersecret0123";
    upstreams.length = 0;
    received.length = 0;
    upstreamPeers = [];
    upgradeGate = undefined;
    sandbox.commands.length = 0;
  });

  function cookie() {
    return signedInHeaders().get("cookie") ?? "";
  }

  function resets() {
    return sandbox.commands.filter(
      (command) =>
        JSON.stringify(command) === JSON.stringify(BROWSER_VIEWER_CLOSED),
    ).length;
  }

  function upgradeStatus(headers: Record<string, string>): Promise<number> {
    return new Promise((resolve, reject) => {
      const request = httpRequest(relayUrl.replace("ws:", "http:"), {
        headers: {
          connection: "Upgrade",
          upgrade: "websocket",
          "sec-websocket-version": "13",
          "sec-websocket-key": "dGhlIHNhbXBsZSBub25jZQ==",
          ...headers,
        },
      });
      request.on("response", (response) => {
        response.resume();
        resolve(response.statusCode ?? 0);
      });
      request.on("upgrade", (_response, socket) => {
        socket.destroy();
        resolve(101);
      });
      request.on("error", reject);
      request.end();
    });
  }

  function connect() {
    const socket = new WebSocket(relayUrl, {
      protocols: ["binary"],
      headers: { origin: APP_ORIGIN, cookie: cookie() },
    });
    socket.binaryType = "arraybuffer";
    const opened = new Promise((resolve) => {
      socket.addEventListener("open", resolve, { once: true });
    });
    const closed = new Promise<number>((resolve) => {
      socket.addEventListener("close", (event) => {
        resolve(event.code);
      });
    });
    const nextMessage = () =>
      new Promise<string>((resolve) => {
        socket.addEventListener(
          "message",
          (event) => {
            resolve(
              new TextDecoder().decode(
                new Uint8Array(event.data as ArrayBuffer),
              ),
            );
          },
          { once: true },
        );
      });
    return { socket, opened, closed, nextMessage };
  }

  async function until(check: () => boolean) {
    const deadline = Date.now() + 2_000;
    while (!check()) {
      if (Date.now() > deadline) throw new Error("Timed out");
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
  }

  it("rejects other hosts and origins, signed-out users and a stopped browser", async () => {
    sandbox.start("/images/a");
    expect(
      await upgradeStatus({
        host: "203.0.113.10",
        origin: APP_ORIGIN,
        cookie: cookie(),
      }),
    ).toBe(403);
    expect(
      await upgradeStatus({ origin: "https://evil.example", cookie: cookie() }),
    ).toBe(403);
    expect(await upgradeStatus({ cookie: cookie() })).toBe(403);
    expect(await upgradeStatus({ origin: APP_ORIGIN })).toBe(401);

    sandbox.stop();
    expect(await upgradeStatus({ origin: APP_ORIGIN, cookie: cookie() })).toBe(
      503,
    );
    expect(upstreams).toHaveLength(0);
  });

  it("relays both ways with the viewer password and keeps the machine up", async () => {
    sandbox.start("/images/a");
    const viewer = connect();
    const greeting = viewer.nextMessage();
    await viewer.opened;
    expect(viewer.socket.protocol).toBe("binary");
    expect(await greeting).toBe("RFB 003.008\n");
    expect(sandbox.viewers).toBe(1);
    expect(sandbox.holds).toBe(0);
    expect(upstreams).toEqual([
      {
        origin: `http://${upstreamAddress?.host ?? ""}:${String(upstreamAddress?.port)}`,
        protocol: "binary",
        authorization: `Basic ${Buffer.from("viewer:fakeviewersecret0123").toString("base64")}`,
        cookie: null,
      },
    ]);

    const reply = viewer.nextMessage();
    viewer.socket.send(new TextEncoder().encode("key"));
    expect(await reply).toBe("echo:key");

    viewer.socket.close();
    await viewer.closed;
    await until(() => sandbox.viewers === 0);
    expect(resets()).toBe(1);
  });

  it("sends messages that arrive before the browser connection opens in order", async () => {
    sandbox.start("/images/a");
    let openUpstream: () => void = () => undefined;
    upgradeGate = new Promise((resolve) => {
      openUpstream = resolve;
    });
    const viewer = connect();
    await viewer.opened;
    viewer.socket.send(new TextEncoder().encode("first"));
    viewer.socket.send(new TextEncoder().encode("second"));

    openUpstream();

    await until(() => received.length === 2);
    expect(received).toEqual(["first", "second"]);
    viewer.socket.close();
    await viewer.closed;
  });

  it("closes the viewer when a message is too large", async () => {
    sandbox.start("/images/a");
    const viewer = connect();
    await viewer.nextMessage();

    viewer.socket.send(new Uint8Array(MAX_VIEWER_MESSAGE_BYTES + 1));

    expect(await viewer.closed).toBe(1009);
    await until(() => sandbox.viewers === 0);
    expect(received).toEqual([]);
  });

  it("resets the screen only after the last viewer leaves", async () => {
    sandbox.start("/images/a");
    const first = connect();
    const second = connect();
    await Promise.all([first.nextMessage(), second.nextMessage()]);
    expect(sandbox.viewers).toBe(2);

    first.socket.close();
    await first.closed;
    await until(() => sandbox.viewers === 1);
    expect(resets()).toBe(0);

    second.socket.close();
    await second.closed;
    await until(() => sandbox.viewers === 0);
    expect(resets()).toBe(1);
  });

  it("closes the viewer when the browser connection closes", async () => {
    sandbox.start("/images/a");
    const viewer = connect();
    await viewer.nextMessage();

    upstreamPeers[0]?.close(1000, "Xvnc stopped");

    expect(await viewer.closed).toBe(1011);
    await until(() => sandbox.viewers === 0);
  });

  it("closes the viewer when the browser has no viewer password", async () => {
    sandbox.start("/images/a");
    sandbox.viewerSecret = undefined;
    const viewer = connect();

    expect(await viewer.closed).toBe(1013);
    await until(() => sandbox.viewers === 0);
    expect(upstreams).toHaveLength(0);
  });

  it("closes the viewer without a screen reset when the machine stops", async () => {
    sandbox.start("/images/a");
    const viewer = connect();
    await viewer.nextMessage();

    sandbox.stop();

    expect(await viewer.closed).toBe(1001);
    await until(() => sandbox.viewers === 0);
    expect(resets()).toBe(0);
  });

  it("closes the viewer when the session ends", async () => {
    sandbox.start("/images/a");
    const viewer = connect();
    await viewer.nextMessage();

    revokeAll(getContainer().cradle.database, { passkeys: false });

    expect(await viewer.closed).toBe(1008);
    await until(() => sandbox.viewers === 0);
  });
});
