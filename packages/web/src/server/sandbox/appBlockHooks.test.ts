import type { HttpHooks } from "@earendil-works/gondolin";
import { describe, expect, it, vi } from "vite-plus/test";

import { createAppBlockingHooks } from "./appBlockHooks.ts";

function ip(hostname: string, address: string) {
  return {
    hostname,
    ip: address,
    family: address.includes(":") ? (6 as const) : (4 as const),
    port: 443,
    protocol: "https" as const,
  };
}

function hooks(
  options: {
    origin?: string;
    resolve?: (host: string) => Promise<string[]>;
    interfaces?: string[];
    inner?: HttpHooks;
    now?: () => number;
  } = {},
) {
  return createAppBlockingHooks(options.inner ?? {}, {
    origin: options.origin ?? "https://assistant.example",
    resolve: options.resolve ?? (() => Promise.resolve(["203.0.113.10"])),
    interfaceAddresses: () => options.interfaces ?? ["198.51.100.7"],
    ...(options.now === undefined ? {} : { now: options.now }),
  });
}

describe("createAppBlockingHooks", () => {
  it("blocks requests to the app hostname on any port and spelling", async () => {
    const blocking = hooks();

    for (const url of [
      "https://assistant.example/api/rpc",
      "http://ASSISTANT.example:8080/",
      "https://assistant.example./",
    ]) {
      expect(await blocking.isRequestAllowed?.(new Request(url))).toBe(false);
    }
    expect(
      await blocking.isRequestAllowed?.(new Request("https://example.com/")),
    ).toBe(true);
  });

  it("blocks the app's addresses and the host's own addresses", async () => {
    const blocking = hooks();

    expect(
      await blocking.isIpAllowed?.(ip("other.example", "203.0.113.10")),
    ).toBe(false);
    expect(
      await blocking.isIpAllowed?.(ip("other.example", "198.51.100.7")),
    ).toBe(false);
    expect(
      await blocking.isIpAllowed?.(ip("other.example", "::ffff:203.0.113.10")),
    ).toBe(false);
    expect(
      await blocking.isIpAllowed?.(ip("assistant.example", "192.0.2.1")),
    ).toBe(false);
    expect(
      await blocking.isIpAllowed?.(ip("example.com", "93.184.215.14")),
    ).toBe(true);
  });

  it("keeps the decisions of the inner hooks", async () => {
    const inner: HttpHooks = {
      isRequestAllowed: () => false,
      isIpAllowed: () => false,
    };
    const blocking = hooks({ inner });

    expect(
      await blocking.isRequestAllowed?.(new Request("https://example.com/")),
    ).toBe(false);
    expect(
      await blocking.isIpAllowed?.(ip("example.com", "93.184.215.14")),
    ).toBe(false);
  });

  it("passes the inner request and response hooks through", async () => {
    const request = new Request("https://api.example.com/");
    const rewritten = new Request("https://api.example.com/?injected=1");
    const response = new Response("ok");
    const inner: HttpHooks = {
      onRequest: vi.fn(() => rewritten),
      onResponse: vi.fn(() => response),
    };
    const blocking = hooks({ inner });

    expect(await blocking.onRequest?.(request)).toBe(rewritten);
    expect(inner.onRequest).toHaveBeenCalledWith(request);
    expect(await blocking.onResponse?.(new Response("raw"), request)).toBe(
      response,
    );
  });

  it("blocks every address until the app address is known", async () => {
    let now = 0;
    const resolve = vi
      .fn<(host: string) => Promise<string[]>>()
      .mockRejectedValueOnce(new Error("dns down"))
      .mockResolvedValue(["203.0.113.10"]);
    const blocking = hooks({ resolve, now: () => now });

    expect(
      await blocking.isIpAllowed?.(ip("example.com", "93.184.215.14")),
    ).toBe(false);

    now = 10_000;
    expect(
      await blocking.isIpAllowed?.(ip("example.com", "93.184.215.14")),
    ).toBe(true);
    expect(
      await blocking.isIpAllowed?.(ip("other.example", "203.0.113.10")),
    ).toBe(false);
  });

  it("blocks only the host name when the app host name does not exist", async () => {
    const onLookupError = vi.fn();
    const blocking = createAppBlockingHooks(
      {},
      {
        origin: "https://assistant.example",
        resolve: () =>
          Promise.reject(
            Object.assign(new Error("not found"), { code: "ENOTFOUND" }),
          ),
        interfaceAddresses: () => [],
        onLookupError,
      },
    );

    expect(
      await blocking.isIpAllowed?.(ip("example.com", "93.184.215.14")),
    ).toBe(true);
    expect(
      await blocking.isIpAllowed?.(ip("assistant.example", "203.0.113.10")),
    ).toBe(false);
    expect(onLookupError).toHaveBeenCalledTimes(1);
  });

  it("blocks requests that name the app in the Host header", async () => {
    const blocking = hooks();

    for (const host of ["assistant.example", "ASSISTANT.example:443"]) {
      expect(
        await blocking.isRequestAllowed?.(
          new Request("https://203.0.113.10/", { headers: { host } }),
        ),
      ).toBe(false);
    }
  });

  it("keeps the last known app addresses when a lookup fails", async () => {
    let now = 0;
    const resolve = vi
      .fn<(host: string) => Promise<string[]>>()
      .mockResolvedValueOnce(["203.0.113.10"])
      .mockRejectedValue(new Error("dns down"));
    const blocking = hooks({ resolve, now: () => now });

    expect(
      await blocking.isIpAllowed?.(ip("other.example", "203.0.113.10")),
    ).toBe(false);

    now = 60_000;
    expect(
      await blocking.isIpAllowed?.(ip("other.example", "203.0.113.10")),
    ).toBe(false);
    expect(
      await blocking.isIpAllowed?.(ip("example.com", "93.184.215.14")),
    ).toBe(true);
    expect(
      await blocking.isRequestAllowed?.(
        new Request("https://assistant.example/"),
      ),
    ).toBe(false);
    expect(resolve).toHaveBeenCalledTimes(2);

    now = 70_000;
    await blocking.isIpAllowed?.(ip("example.com", "93.184.215.14"));
    expect(resolve).toHaveBeenCalledTimes(3);
  });

  it("resolves the app hostname again after a minute", async () => {
    let now = 0;
    const resolve = vi.fn(() => Promise.resolve(["203.0.113.10"]));
    const blocking = hooks({ resolve, now: () => now });

    await blocking.isIpAllowed?.(ip("example.com", "93.184.215.14"));
    await blocking.isIpAllowed?.(ip("example.com", "93.184.215.14"));
    expect(resolve).toHaveBeenCalledTimes(1);

    now = 60_000;
    await blocking.isIpAllowed?.(ip("example.com", "93.184.215.14"));
    expect(resolve).toHaveBeenCalledTimes(2);
  });

  it("does not resolve a local app hostname", async () => {
    const resolve = vi.fn(() => Promise.resolve(["203.0.113.10"]));
    const blocking = hooks({ origin: "http://localhost:3000", resolve });

    expect(
      await blocking.isIpAllowed?.(ip("example.com", "93.184.215.14")),
    ).toBe(true);
    expect(resolve).not.toHaveBeenCalled();
  });
});
