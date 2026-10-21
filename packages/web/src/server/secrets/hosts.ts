import ipaddr from "ipaddr.js";

export const SECRET_HOSTS_MAX = 20;
export const SECRET_HOST_MAX_LENGTH = 253;
const HOST_CHARACTERS = /^[\p{L}\p{N}\p{M}.-]+$/u;

export function normalizeSecretHost(input: string): string | undefined {
  if (
    input.length === 0 ||
    input.length > SECRET_HOST_MAX_LENGTH ||
    !HOST_CHARACTERS.test(input) ||
    input.startsWith(".") ||
    input.endsWith(".")
  ) {
    return undefined;
  }
  let url: URL;
  try {
    url = new URL(`https://${input}/`);
  } catch {
    return undefined;
  }
  const host = url.hostname;
  if (
    host.length > SECRET_HOST_MAX_LENGTH ||
    !host.includes(".") ||
    host.endsWith(".") ||
    ipaddr.isValid(host)
  ) {
    return undefined;
  }
  return host;
}
