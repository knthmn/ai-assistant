import { urlHostname } from "@/server/net/addresses";

const ONE_TIME_WORD =
  /^(?:unsubscribe|verif|confirm|magic|token|reset|login|signin|o?auth(?!or)|invit|activat|approv|accept|decline|cancel|delete|redeem|claim|callback|otp$)/u;
const ONE_TIME_KEY = /^(?:code|sig|signature)$/iu;
const RANDOM_VALUE_MIN_LENGTH = 32;
const RANDOM_VALUE = /^[\w~.+/=%-]+$/u;
const RANDOM_BITS_PER_CHARACTER = 3;

export function normalizePreviewUrl(url: string): string | undefined {
  if (!URL.canParse(url)) return undefined;
  const parsed = new URL(url);
  parsed.hash = "";
  return parsed.href;
}

function words(value: string): string[] {
  const parts = value
    .toLowerCase()
    .split(/[^a-z0-9]+/u)
    .filter((word) => word !== "");
  return [
    ...parts,
    ...parts.slice(1).map((word, index) => `${parts[index] ?? ""}${word}`),
  ];
}

function hasOneTimeWord(value: string): boolean {
  let decoded = value;
  try {
    decoded = decodeURIComponent(value);
  } catch {
    decoded = value;
  }
  return words(decoded).some((word) => ONE_TIME_WORD.test(word));
}

function entropy(value: string): number {
  const counts = new Map<string, number>();
  for (const character of value) {
    counts.set(character, (counts.get(character) ?? 0) + 1);
  }
  let bits = 0;
  for (const count of counts.values()) {
    const share = count / value.length;
    bits -= share * Math.log2(share);
  }
  return bits;
}

export function looksRandom(value: string): boolean {
  return (
    value.length >= RANDOM_VALUE_MIN_LENGTH &&
    RANDOM_VALUE.test(value) &&
    /\d/u.test(value) &&
    /[a-z]/iu.test(value) &&
    entropy(value) >= RANDOM_BITS_PER_CHARACTER
  );
}

export function hasDefaultPort(url: URL): boolean {
  return (
    (url.protocol === "http:" || url.protocol === "https:") && url.port === ""
  );
}

export function skipPreview(url: URL, appOrigin: string): boolean {
  if (!hasDefaultPort(url)) return true;
  if (url.username !== "" || url.password !== "") return true;
  if (urlHostname(url) === urlHostname(new URL(appOrigin))) return true;
  if (url.pathname.split("/").some(hasOneTimeWord)) return true;
  for (const [key, value] of url.searchParams) {
    if (ONE_TIME_KEY.test(key) || hasOneTimeWord(key) || looksRandom(value)) {
      return true;
    }
  }
  return false;
}
