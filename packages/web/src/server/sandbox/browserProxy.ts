import { createServer, type IncomingMessage } from "node:http";
import type { AddressInfo, Socket } from "node:net";
import { connect as netConnect } from "node:net";
import type { Duplex } from "node:stream";

import type { Logger } from "pino";

import {
  createDestinationGuard,
  type Resolve,
} from "@/server/net/publicDestination";

export const BROWSER_PROXY_HOST = "browser-proxy.internal";
export const BROWSER_PROXY_PORT = 3128;
const TLS_PORT = 443;
const CONNECT_TIMEOUT_MS = 15_000;

export type BrowserProxy = {
  port: number;
  close(): Promise<void>;
};

export type BrowserProxyOptions = {
  origin: string;
  logger?: Pick<Logger, "debug">;
  resolve?: Resolve;
  interfaceAddresses?: () => string[];
  allowedInternalHosts?: readonly string[];
  connect?: (address: string, port: number) => Socket;
};

export async function startBrowserProxy(
  options: BrowserProxyOptions,
): Promise<BrowserProxy> {
  const guard = createDestinationGuard(options);
  const connect =
    options.connect ??
    ((host: string, port: number) => netConnect({ host, port }));
  const sockets = new Set<Duplex>();

  const server = createServer((_request, response) => {
    response.writeHead(405, { connection: "close" }).end();
  });

  server.on("connect", (request: IncomingMessage, client: Duplex, head) => {
    sockets.add(client);
    client.on("close", () => sockets.delete(client));
    client.on("error", () => client.destroy());
    void tunnel(request.url ?? "", client, head);
  });

  async function tunnel(authority: string, client: Duplex, head: Buffer) {
    const target = parseAuthority(authority);
    if (target === undefined || target.port !== TLS_PORT) {
      refuse(client, 403);
      return;
    }
    if (guard.hostBlocked(target.url)) {
      refuse(client, 403);
      return;
    }
    let addresses;
    try {
      addresses = await guard.publicAddresses(
        target.url,
        guard.deniedAddresses(),
        AbortSignal.timeout(CONNECT_TIMEOUT_MS),
      );
    } catch {
      refuse(client, 502);
      return;
    }
    const address = addresses?.[0];
    if (address === undefined) {
      options.logger?.debug(
        { host: target.url.hostname },
        "Browser proxy refused a destination",
      );
      refuse(client, 403);
      return;
    }
    if (client.destroyed) return;

    const upstream = connect(address.address, target.port);
    sockets.add(upstream);
    upstream.setTimeout(CONNECT_TIMEOUT_MS, () => upstream.destroy());
    upstream.once("connect", () => {
      upstream.setTimeout(0);
      client.write("HTTP/1.1 200 Connection Established\r\n\r\n");
      if (head.length > 0) upstream.write(head);
      upstream.pipe(client);
      client.pipe(upstream);
    });
    upstream.on("error", () => {
      if (upstream.connecting) refuse(client, 502);
      else client.destroy();
    });
    upstream.on("close", () => {
      sockets.delete(upstream);
      client.destroy();
    });
    client.on("close", () => upstream.destroy());
  }

  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      server.off("error", reject);
      resolve();
    });
  });

  return {
    port: (server.address() as AddressInfo).port,
    close: () =>
      new Promise<void>((resolve) => {
        for (const socket of sockets) socket.destroy();
        server.close(() => {
          resolve();
        });
      }),
  };
}

function parseAuthority(
  authority: string,
): { url: URL; port: number } | undefined {
  let url: URL;
  try {
    url = new URL(`https://${authority}/`);
  } catch {
    return undefined;
  }
  // bearer:disable javascript_lang_observable_timing
  if (
    url.username !== "" ||
    url.password !== "" ||
    url.pathname !== "/" ||
    url.search !== "" ||
    url.hash !== ""
  ) {
    return undefined;
  }
  return { url, port: url.port === "" ? TLS_PORT : Number(url.port) };
}

function refuse(client: Duplex, status: 403 | 502): void {
  if (client.destroyed) return;
  const reason = status === 403 ? "Forbidden" : "Bad Gateway";
  client.end(
    `HTTP/1.1 ${String(status)} ${reason}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`,
  );
}
