import { networkInterfaces } from "node:os";

import ipaddr from "ipaddr.js";

export function urlHostname(url: URL): string {
  return normalizeHostname(url.hostname);
}

export function normalizeHostname(host: string): string {
  return host
    .replace(/^\[|\]$/g, "")
    .replace(/\.$/, "")
    .toLowerCase();
}

export function isLocalName(host: string): boolean {
  return (
    host === "localhost" ||
    host.endsWith(".localhost") ||
    host.endsWith(".local") ||
    (!host.includes(".") && !host.includes(":"))
  );
}

export function normalizeAddress(address: string): string {
  return ipaddr.process(address).toNormalizedString();
}

export function hostInterfaceAddresses(): string[] {
  return Object.values(networkInterfaces()).flatMap(
    (entries) => entries?.map((entry) => entry.address) ?? [],
  );
}
