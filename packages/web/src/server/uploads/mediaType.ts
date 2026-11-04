import { lookup } from "mime-types";

import { isInlineImage } from "@/definitions/attachment.defn";

export const SNIFF_BYTES = 16;

const DECLARED_TYPE =
  /^[a-z0-9][a-z0-9!#$&^_.+-]*\/[a-z0-9][a-z0-9!#$&^_.+-]*$/;
const FALLBACK_TYPE = "application/octet-stream";

const TYPE_ALIASES: ReadonlyMap<string, string> = new Map([
  ["audio/x-m4a", "audio/mp4"],
  ["audio/m4a", "audio/mp4"],
  ["audio/mp3", "audio/mpeg"],
  ["audio/x-wav", "audio/wav"],
  ["audio/wave", "audio/wav"],
  ["audio/vnd.wave", "audio/wav"],
]);

function canonicalType(type: string): string {
  return TYPE_ALIASES.get(type) ?? type;
}

function startsWith(bytes: Uint8Array, prefix: readonly number[], offset = 0) {
  return prefix.every((value, index) => bytes[offset + index] === value);
}

function ascii(text: string): number[] {
  return Array.from(text, (character) => character.charCodeAt(0));
}

export function sniffImageType(head: Uint8Array): string | undefined {
  if (startsWith(head, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) {
    return "image/png";
  }
  if (startsWith(head, [0xff, 0xd8, 0xff])) return "image/jpeg";
  if (startsWith(head, ascii("GIF87a")) || startsWith(head, ascii("GIF89a"))) {
    return "image/gif";
  }
  if (startsWith(head, ascii("RIFF")) && startsWith(head, ascii("WEBP"), 8)) {
    return "image/webp";
  }
  return undefined;
}

export function detectMediaType(input: {
  head: Uint8Array;
  name: string;
  declaredType?: string | undefined;
}): string {
  const image = sniffImageType(input.head);
  if (image !== undefined) return image;

  const declared = input.declaredType?.toLowerCase();
  if (
    declared !== undefined &&
    DECLARED_TYPE.test(declared) &&
    !isInlineImage(declared)
  ) {
    return canonicalType(declared);
  }
  const guessed = lookup(input.name);
  if (guessed !== false && !isInlineImage(guessed)) {
    return canonicalType(guessed);
  }
  return FALLBACK_TYPE;
}
