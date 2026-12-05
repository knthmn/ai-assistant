import { once } from "node:events";
import { type AddressInfo, connect, createServer, type Server } from "node:net";

import { afterEach, describe, expect, it } from "vite-plus/test";

import {
  BROWSER_PROXY_HOST,
  BROWSER_PROXY_PORT,
  type BrowserProxy,
  startBrowserProxy,
} from "./browserProxy.ts";
import { GUEST_FILES } from "./guestFiles.ts";

const PUBLIC_ADDRESS = "93.184.215.14";

let proxy: BrowserProxy | undefined;
let upstream: Server | undefined;
let connected: { address: string; port: number }[] = [];

afterEach(async () => {
  await proxy?.close();
  upstream?.close();
  proxy = undefined;
  upstream = undefined;
  connected = [];
});

async function startEchoUpstream(): Promise<number> {
  upstream = createServer((socket) => socket.pipe(socket));
  upstream.listen(0, "127.0.0.1");
  await once(upstream, "listening");
  return (upstream.address() as AddressInfo).port;
}

async function start(
  addresses: Record<string, string[]> = {
    "example.com": [PUBLIC_ADDRESS],
  },
  allowedInternalHosts: string[] = [],
) {
  const echoPort = await startEchoUpstream();
  proxy = await startBrowserProxy({
    origin: "https://assistant.example",
    interfaceAddresses: () => ["198.51.100.7"],
    allowedInternalHosts,
    resolve: (host) =>
      Promise.resolve(
        (addresses[host] ?? []).map((address) => ({
          address,
          family: address.includes(":") ? 6 : 4,
        })),
      ),
    connect: (address, port) => {
      connected.push({ address, port });
      return connect({ host: "127.0.0.1", port: echoPort });
    },
  });
  return proxy;
}

async function request(port: number, text: string): Promise<string> {
  const socket = connect({ host: "127.0.0.1", port });
  socket.setEncoding("utf8");
  await once(socket, "connect");
  socket.write(text);
  let received = "";
  socket.on("data", (chunk: string) => {
    received += chunk;
    if (received.endsWith("ping")) socket.end();
  });
  await once(socket, "close");
  return received;
}

const connectTo = (authority: string, body = "") =>
  `CONNECT ${authority} HTTP/1.1\r\nHost: ${authority}\r\n\r\n${body}`;

describe("startBrowserProxy", () => {
  it("tunnels TLS connections to public hosts on port 443", async () => {
    const { port } = await start();

    const response = await request(port, connectTo("example.com:443", "ping"));

    expect(response).toBe("HTTP/1.1 200 Connection Established\r\n\r\nping");
    expect(connected).toEqual([{ address: PUBLIC_ADDRESS, port: 443 }]);
  });

  it.each([
    ["another port", "example.com:22"],
    ["the app host", "assistant.example:443"],
    ["a local name", "localhost:443"],
    ["a private address", "internal.example:443"],
    ["a host interface address", "self.example:443"],
    ["an unresolved host", "missing.example:443"],
    ["a malformed authority", "example.com/path:443"],
  ])("refuses %s", async (_name, authority) => {
    const { port } = await start({
      "example.com": [PUBLIC_ADDRESS],
      "assistant.example": [PUBLIC_ADDRESS],
      "internal.example": [PUBLIC_ADDRESS, "192.168.1.10"],
      "self.example": ["198.51.100.7"],
    });

    const response = await request(port, connectTo(authority));

    expect(response).toMatch(/^HTTP\/1\.1 (403|400)/);
    expect(connected).toEqual([]);
  });

  it("tunnels to private addresses of allowed internal hosts only", async () => {
    const hosts = {
      "vault.example": ["100.64.0.2"],
      "loopback.example": ["127.0.0.2"],
      "self.example": ["198.51.100.7"],
      "other.example": ["192.168.1.10"],
    };
    const { port } = await start(hosts, [
      "vault.example",
      "loopback.example",
      "self.example",
    ]);

    expect(await request(port, connectTo("vault.example:443", "ping"))).toBe(
      "HTTP/1.1 200 Connection Established\r\n\r\nping",
    );
    expect(connected).toEqual([{ address: "100.64.0.2", port: 443 }]);

    for (const host of ["loopback.example", "self.example", "other.example"]) {
      expect(await request(port, connectTo(`${host}:443`))).toMatch(
        /^HTTP\/1\.1 403/,
      );
    }
    expect(connected).toHaveLength(1);
  });

  it("refuses plain proxy requests", async () => {
    const { port } = await start();

    const response = await request(
      port,
      "GET http://example.com/ HTTP/1.1\r\nHost: example.com\r\nConnection: close\r\n\r\n",
    );

    expect(response).toMatch(/^HTTP\/1\.1 405/);
    expect(connected).toEqual([]);
  });

  it("is the proxy that the guest browser uses", () => {
    expect(GUEST_FILES["browser-desktop"]).toContain(
      `PROXY=${BROWSER_PROXY_HOST}:${String(BROWSER_PROXY_PORT)}`,
    );
  });
});
