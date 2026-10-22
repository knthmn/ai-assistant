import { lookup } from "node:dns/promises";

import type { HttpHooks } from "@earendil-works/gondolin";
import ipaddr from "ipaddr.js";

import {
  hostInterfaceAddresses,
  isLocalName,
  normalizeAddress,
  normalizeHostname,
  urlHostname,
} from "../net/addresses.ts";

const APP_ADDRESS_TTL_MS = 60_000;
const APP_ADDRESS_RETRY_MS = 10_000;
const NO_ADDRESS_CODES = new Set(["ENOTFOUND", "ENODATA"]);

type Resolve = (host: string) => Promise<string[]>;

type AppBlockOptions = {
  origin: string;
  onLookupError?: (error: unknown) => void;
  resolve?: Resolve;
  interfaceAddresses?: () => string[];
  now?: () => number;
};

async function resolveAll(host: string): Promise<string[]> {
  const entries = await lookup(host, { all: true });
  return entries.map((entry) => entry.address);
}

export function createAppBlockingHooks(
  inner: HttpHooks,
  options: AppBlockOptions,
): HttpHooks {
  const appHost = urlHostname(new URL(options.origin));
  const resolve = options.resolve ?? resolveAll;
  const interfaces = options.interfaceAddresses ?? hostInterfaceAddresses;
  const now = options.now ?? Date.now;
  let cached:
    | { at: number; ttl: number; addresses: Promise<Set<string> | undefined> }
    | undefined;
  let lastKnown: Set<string> | undefined;

  async function lookUpAppAddresses(): Promise<Set<string>> {
    const found = new Set<string>();
    if (ipaddr.isValid(appHost)) {
      found.add(normalizeAddress(appHost));
    } else if (!isLocalName(appHost)) {
      for (const address of await resolve(appHost)) {
        found.add(normalizeAddress(address));
      }
    }
    return found;
  }

  function appAddresses(): Promise<Set<string> | undefined> {
    if (cached !== undefined && now() - cached.at < cached.ttl) {
      return cached.addresses;
    }
    const entry: NonNullable<typeof cached> = {
      at: now(),
      ttl: APP_ADDRESS_TTL_MS,
      addresses: lookUpAppAddresses().then(
        (found) => {
          lastKnown = found;
          return found;
        },
        (error: unknown) => {
          entry.ttl = APP_ADDRESS_RETRY_MS;
          options.onLookupError?.(error);
          if (
            lastKnown === undefined &&
            error instanceof Error &&
            "code" in error &&
            typeof error.code === "string" &&
            NO_ADDRESS_CODES.has(error.code)
          ) {
            return new Set<string>();
          }
          return lastKnown;
        },
      ),
    };
    cached = entry;
    return entry.addresses;
  }

  async function deniedAddress(ip: string): Promise<boolean> {
    let address: string;
    try {
      address = normalizeAddress(ip);
    } catch {
      return true;
    }
    if (interfaces().some((entry) => safeNormalize(entry) === address)) {
      return true;
    }
    const appAddressSet = await appAddresses();
    return appAddressSet === undefined || appAddressSet.has(address);
  }

  return {
    ...inner,
    isRequestAllowed: async (request) => {
      if (urlHostname(new URL(request.url)) === appHost) return false;
      const host = request.headers.get("host");
      if (host !== null && hostHeaderName(host) === appHost) return false;
      return (await inner.isRequestAllowed?.(request)) ?? true;
    },
    isIpAllowed: async (info) => {
      if (normalizeHostname(info.hostname) === appHost) return false;
      if (await deniedAddress(info.ip)) return false;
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

function hostHeaderName(host: string): string {
  try {
    return urlHostname(new URL(`http://${host}`));
  } catch {
    return normalizeHostname(host);
  }
}
