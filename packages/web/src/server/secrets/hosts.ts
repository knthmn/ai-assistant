import ipaddr from "ipaddr.js";
import { getDomain } from "tldts";

export const SECRET_HOSTS_MAX = 20;
export const SECRET_HOST_MAX_LENGTH = 253;
const HOST_CHARACTERS = /^[\p{L}\p{N}\p{M}.-]+$/u;
const DNS_LABEL = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;

export function normalizeSecretHost(input: string): string | undefined {
  const wildcard = input.startsWith("*.");
  const suffix = wildcard ? input.slice(2) : input;
  if (
    input.length === 0 ||
    input.length > SECRET_HOST_MAX_LENGTH ||
    !HOST_CHARACTERS.test(suffix) ||
    suffix.startsWith(".") ||
    suffix.endsWith(".") ||
    suffix.split(".").some((label) => label.length === 0)
  ) {
    return undefined;
  }
  let url: URL;
  try {
    url = new URL(`https://${suffix}/`);
  } catch {
    return undefined;
  }
  const host = url.hostname;
  if (
    host.length + (wildcard ? 2 : 0) > SECRET_HOST_MAX_LENGTH ||
    !host.includes(".") ||
    host.endsWith(".") ||
    ipaddr.isValid(host) ||
    host.split(".").some((label) => !DNS_LABEL.test(label)) ||
    (wildcard && getDomain(host, { allowPrivateDomains: true }) === null)
  ) {
    return undefined;
  }
  return wildcard ? `*.${host}` : host;
}

export function matchesSecretHost(hostname: string, pattern: string): boolean {
  const host = normalizeSecretHost(hostname);
  const normalizedPattern = normalizeSecretHost(pattern);
  if (
    host === undefined ||
    normalizedPattern === undefined ||
    host.startsWith("*.")
  ) {
    return false;
  }
  if (!normalizedPattern.startsWith("*.")) return host === normalizedPattern;
  const suffix = normalizedPattern.slice(1);
  return host.length > suffix.length && host.endsWith(suffix);
}
