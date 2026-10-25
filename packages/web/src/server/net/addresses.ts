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

const HOST_HEADER = /^(?:\[([0-9a-f:.]+)\]|([a-z0-9._-]+))(?::(\d{1,5}))?$/i;

export function hostHeaderHostname(host: string): string | undefined {
  const match = HOST_HEADER.exec(host);
  if (match === null) return undefined;
  const [, ipv6, name, port] = match;
  if (port !== undefined && Number(port) > 65535) return undefined;
  if (ipv6 !== undefined && !ipaddr.IPv6.isValid(ipv6)) return undefined;
  return normalizeHostname(ipv6 ?? name ?? "");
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
