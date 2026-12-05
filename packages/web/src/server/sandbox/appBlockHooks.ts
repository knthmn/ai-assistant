import type { HttpHooks } from "@earendil-works/gondolin";

import {
  hostHeaderHostname,
  hostInterfaceAddresses,
  normalizeAddress,
  normalizeHostname,
  urlHostname,
} from "../net/addresses.ts";
import {
  createHostMatcher,
  internalAddress,
  publicAddress,
} from "../net/publicDestination.ts";

const INTERNAL_PORTS = new Set([80, 443]);

export type AppBlockOptions = {
  origin: string;
  interfaceAddresses?: () => string[];
  allowedInternalHosts?: readonly string[];
};

export function createAppBlockingHooks(
  inner: HttpHooks,
  options: AppBlockOptions,
): HttpHooks {
  const appHost = urlHostname(new URL(options.origin));
  const interfaces = options.interfaceAddresses ?? hostInterfaceAddresses;
  const internalHost = createHostMatcher(options.allowedInternalHosts);

  function deniedAddress(ip: string): boolean {
    let address: string;
    try {
      address = normalizeAddress(ip);
    } catch {
      return true;
    }
    return interfaces().some((entry) => safeNormalize(entry) === address);
  }

  return {
    ...inner,
    isRequestAllowed: async (request) => {
      const urlHost = urlHostname(new URL(request.url));
      if (urlHost === appHost) return false;
      const host = request.headers.get("host");
      if (host !== null && hostHeaderHostname(host) !== urlHost) return false;
      return (await inner.isRequestAllowed?.(request)) ?? true;
    },
    isIpAllowed: async (info) => {
      if (normalizeHostname(info.hostname) === appHost) return false;
      if (deniedAddress(info.ip)) return false;
      if (
        internalHost(info.hostname) &&
        !publicAddress(info.ip) &&
        !(internalAddress(info.ip) && INTERNAL_PORTS.has(info.port))
      )
        return false;
      return (await inner.isIpAllowed?.(info)) ?? true;
    },
  };
}

function safeNormalize(address: string): string | undefined {
  try {
    return normalizeAddress(address);
  } catch {
    return undefined;
  }
}
