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
    interfaces?: string[];
    inner?: HttpHooks;
  } = {},
) {
  return createAppBlockingHooks(options.inner ?? {}, {
    origin: options.origin ?? "https://assistant.example",
    interfaceAddresses: () => options.interfaces ?? ["198.51.100.7"],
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

  it("blocks the app hostname and the host's own addresses", async () => {
    const blocking = hooks();

    expect(
      await blocking.isIpAllowed?.(ip("other.example", "198.51.100.7")),
    ).toBe(false);
    expect(
      await blocking.isIpAllowed?.(ip("other.example", "::ffff:198.51.100.7")),
    ).toBe(false);
    expect(
      await blocking.isIpAllowed?.(ip("assistant.example", "192.0.2.1")),
    ).toBe(false);
    expect(
      await blocking.isIpAllowed?.(ip("example.com", "93.184.215.14")),
    ).toBe(true);
  });

  it("allows other hosts on the same addresses as the app", async () => {
    const blocking = hooks();

    expect(
      await blocking.isIpAllowed?.(ip("other.example", "203.0.113.10")),
    ).toBe(true);
    expect(
      await blocking.isRequestAllowed?.(
        new Request("https://other.example/", {
          headers: { host: "other.example" },
        }),
      ),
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

  it("blocks requests whose Host header differs from the URL or does not parse", async () => {
    const blocking = hooks();

    for (const host of [
      "assistant.example:99999",
      "other.example",
      "x@other.example",
      "[::1",
    ]) {
      expect(
        await blocking.isRequestAllowed?.(
          new Request("https://shared.example/", { headers: { host } }),
        ),
      ).toBe(false);
    }
    expect(
      await blocking.isRequestAllowed?.(
        new Request("https://shared.example/", {
          headers: { host: "SHARED.example.:8443" },
        }),
      ),
    ).toBe(true);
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
});
