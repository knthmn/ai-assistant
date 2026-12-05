// @vitest-environment node
import {
  createHttpHooks,
  HttpRequestBlockedError,
} from "@earendil-works/gondolin";
import { describe, expect, it } from "vite-plus/test";

import { SecretRuntime } from "../secrets/SecretRuntime.ts";
import { createVmHttpHooks } from "./vmHttpHooks.ts";

function check(hooks: ReturnType<typeof createVmHttpHooks>) {
  return (hostname: string, ip: string, port = 443) =>
    Promise.resolve(
      hooks.isIpAllowed?.({
        hostname,
        ip,
        family: ip.includes(":") ? 6 : 4,
        port,
        protocol: port === 80 ? "http" : "https",
      }),
    );
}

describe("createVmHttpHooks", () => {
  const hooks = createVmHttpHooks(
    { createHttpHooks, HttpRequestBlockedError },
    new SecretRuntime(),
    {
      origin: "https://assistant.example",
      interfaceAddresses: () => ["172.18.0.10", "127.0.0.1"],
      allowedInternalHosts: ["vault.example", "assistant.example"],
    },
  );
  const allowed = check(hooks);

  it("allows private addresses of allowed internal hosts on web ports", async () => {
    await expect(allowed("vault.example", "100.64.0.2")).resolves.toBe(true);
    await expect(allowed("vault.example", "192.168.1.10", 80)).resolves.toBe(
      true,
    );
    await expect(allowed("example.com", "93.184.215.14")).resolves.toBe(true);
  });

  it.each([
    ["an unlisted host", "other.example", "100.64.0.2", 443],
    ["another port", "vault.example", "100.64.0.2", 8080],
    ["loopback", "vault.example", "127.0.0.2", 443],
    ["cloud metadata", "vault.example", "169.254.169.254", 80],
    ["a host interface", "vault.example", "172.18.0.10", 443],
    ["the app host", "assistant.example", "10.0.0.5", 443],
  ])("blocks %s", async (_name, hostname, ip, port) => {
    await expect(allowed(hostname, ip, port)).resolves.toBe(false);
  });
});
