import { describe, expect, it } from "vite-plus/test";

import { matchesSecretHost, normalizeSecretHost } from "./hosts";

describe("secret hosts", () => {
  it.each([
    ["API.Example.COM", "api.example.com"],
    ["*.Example.COM", "*.example.com"],
    ["*.BÜCHER.example", "*.xn--bcher-kva.example"],
    ["bücher.example", "xn--bcher-kva.example"],
    ["*.tenant.github.io", "*.tenant.github.io"],
    ["*.sub.example.co.uk", "*.sub.example.co.uk"],
  ])("normalizes %s", (input, output) => {
    expect(normalizeSecretHost(input)).toBe(output);
  });

  it.each([
    "*",
    "*.com",
    "*.co.uk",
    "*.github.io",
    "*.appspot.com",
    "*.127.0.0.1",
    "*.0x7f.1",
    "*.[::1]",
    "api*.example.com",
    "a.*.example.com",
    "*.*.example.com",
    "*.bad..example.com",
    "*.bad-.example.com",
    "*.-bad.example.com",
    "*.bad_example.com",
    "*.example.com.",
    "*.localhost",
    "*.example.com:443",
    "https://*.example.com",
    `*.${"a".repeat(64)}.example.com`,
  ])("rejects %s", (input) => {
    expect(normalizeSecretHost(input)).toBeUndefined();
  });

  it("matches exact hosts and wildcard subdomains only", () => {
    expect(matchesSecretHost("API.EXAMPLE.COM", "api.example.com")).toBe(true);
    expect(matchesSecretHost("example.com", "*.example.com")).toBe(false);
    expect(matchesSecretHost("api.example.com", "*.example.com")).toBe(true);
    expect(matchesSecretHost("v1.api.example.com", "*.example.com")).toBe(true);
    expect(matchesSecretHost("example.com.evil.test", "*.example.com")).toBe(
      false,
    );
    expect(matchesSecretHost("badexample.com", "*.example.com")).toBe(false);
    expect(matchesSecretHost("api.example.com", "example.com")).toBe(false);
    expect(matchesSecretHost("bücher.example", "xn--bcher-kva.example")).toBe(
      true,
    );
    expect(
      matchesSecretHost("api.bücher.example", "*.xn--bcher-kva.example"),
    ).toBe(true);
    expect(matchesSecretHost("tenant.github.io", "*.tenant.github.io")).toBe(
      false,
    );
    expect(
      matchesSecretHost("a.b.tenant.github.io", "*.tenant.github.io"),
    ).toBe(true);
    expect(matchesSecretHost("other.github.io", "*.tenant.github.io")).toBe(
      false,
    );
    expect(matchesSecretHost("api.example.com", "*.com")).toBe(false);
  });
});
