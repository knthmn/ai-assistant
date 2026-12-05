import { lookup, type LookupAddress } from "node:dns";
import type { LookupFunction } from "node:net";
import { promisify } from "node:util";

import ipaddr from "ipaddr.js";

import {
  hostInterfaceAddresses,
  isLocalName,
  normalizeAddress,
  normalizeHostname,
  urlHostname,
} from "@/server/net/addresses";

const resolveAll = promisify(lookup);

export type Resolve = (hostname: string) => Promise<LookupAddress[]>;

export function publicAddress(address: string): boolean {
  try {
    const parsed = ipaddr.process(address);
    if (parsed.range() !== "unicast") return false;
    return parsed.kind() !== "ipv6" || parsed.match(ipaddr.parse("2000::"), 3);
  } catch {
    return false;
  }
}

const INTERNAL_RANGES = new Set(["private", "carrierGradeNat", "uniqueLocal"]);

export function internalAddress(address: string): boolean {
  try {
    return INTERNAL_RANGES.has(ipaddr.process(address).range());
  } catch {
    return false;
  }
}

export function createHostMatcher(hosts: readonly string[] = []) {
  const allowed = new Set(hosts.map(normalizeHostname));
  return (hostname: string): boolean =>
    allowed.has(normalizeHostname(hostname));
}

export function createPinnedLookup(
  addresses: readonly LookupAddress[],
): LookupFunction {
  return (_host, options, callback) => {
    if (options.all) {
      callback(null, [...addresses]);
    } else {
      const first = addresses[0];
      if (first === undefined) {
        callback(new Error("No public address available"), "", 4);
      } else {
        callback(null, first.address, first.family);
      }
    }
  };
}

export async function untilAborted<T>(
  work: Promise<T>,
  signal: AbortSignal,
): Promise<T> {
  let abort: (() => void) | undefined;
  try {
    return await Promise.race([
      work,
      new Promise<never>((_resolve, reject) => {
        abort = () => {
          reject(
            signal.reason instanceof Error
              ? signal.reason
              : new Error("Request cancelled"),
          );
        };
        if (signal.aborted) abort();
        else signal.addEventListener("abort", abort, { once: true });
      }),
    ]);
  } finally {
    if (abort !== undefined) signal.removeEventListener("abort", abort);
  }
}

export function createDestinationGuard(options: {
  origin: string;
  resolve?: Resolve;
  interfaceAddresses?: () => string[];
  allowedInternalHosts?: readonly string[];
}) {
  const internalHost = createHostMatcher(options.allowedInternalHosts);
  const originHost = urlHostname(new URL(options.origin));
  const resolve: Resolve =
    options.resolve ?? ((host) => resolveAll(host, { all: true }));
  const interfaces = options.interfaceAddresses ?? hostInterfaceAddresses;

  async function addresses(
    host: string,
    signal: AbortSignal,
  ): Promise<LookupAddress[]> {
    if (ipaddr.isValid(host)) {
      return [
        { address: host, family: ipaddr.parse(host).kind() === "ipv4" ? 4 : 6 },
      ];
    }
    return untilAborted(resolve(host), signal);
  }

  return {
    deniedAddresses(): Set<string> {
      return new Set(interfaces().map(normalizeAddress));
    },

    hostBlocked(url: URL): boolean {
      const host = urlHostname(url);
      return (
        url.username !== "" ||
        url.password !== "" ||
        host === originHost ||
        isLocalName(host) ||
        host.includes("%")
      );
    },

    async publicAddresses(
      url: URL,
      denied: ReadonlySet<string>,
      signal: AbortSignal,
    ): Promise<LookupAddress[] | null> {
      const host = urlHostname(url);
      const resolved = await addresses(host, signal);
      if (
        resolved.length === 0 ||
        resolved.some(
          (entry) =>
            !(
              publicAddress(entry.address) ||
              (internalHost(host) && internalAddress(entry.address))
            ) || denied.has(normalizeAddress(entry.address)),
        )
      )
        return null;
      return resolved;
    },
  };
}
