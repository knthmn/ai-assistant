import { describe, expect, it } from "vite-plus/test";

import { createAppHostCheck, misdirectedRequest } from "./appHost.ts";

function request(host: string | undefined): Request {
  const result = new Request("http://placeholder/");
  result.headers.delete("host");
  if (host !== undefined) result.headers.set("host", host);
  Object.defineProperty(result, "ip", { value: "127.0.0.1" });
  return result;
}

describe("createAppHostCheck", () => {
  const isAppHost = createAppHostCheck("https://assistant.example");

  it("accepts the app hostname on any port and spelling", () => {
    for (const host of [
      "assistant.example",
      "ASSISTANT.example:443",
      "assistant.example.",
    ]) {
      expect(isAppHost(request(host))).toBe(true);
    }
  });

  it("rejects other hosts, loopback names, raw addresses and malformed values", () => {
    for (const host of [
      "other.example",
      "localhost:3000",
      "127.0.0.1:3000",
      "[::1]:3000",
      "203.0.113.10",
      "[2001:db8::1]:443",
      "assistant.example.evil.example",
      "x@assistant.example",
      "assistant.example/path",
      "assistant.example:443:443",
      "assistant.example:99999",
      "[assistant.example]",
      "",
    ]) {
      expect(isAppHost(request(host))).toBe(false);
    }
    expect(isAppHost(request(undefined))).toBe(false);
  });

  it("accepts a local app hostname", () => {
    const isLocalAppHost = createAppHostCheck("http://localhost:3000");

    expect(isLocalAppHost(request("localhost:3100"))).toBe(true);
    expect(isLocalAppHost(request("127.0.0.1:3000"))).toBe(false);
  });
});

describe("misdirectedRequest", () => {
  it("answers 421 without caching", async () => {
    const response = misdirectedRequest();

    expect(response.status).toBe(421);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(await response.text()).toBe("Misdirected Request");
  });
});
