const MAX_NAME_BYTES = 200;
const MAX_EXTENSION_BYTES = 20;
const FALLBACK_NAME = "file";

const encoder = new TextEncoder();

function byteLength(text: string): number {
  return encoder.encode(text).byteLength;
}

function truncateToBytes(text: string, maxBytes: number): string {
  let result = "";
  let bytes = 0;
  for (const character of text) {
    const size = byteLength(character);
    if (bytes + size > maxBytes) break;
    result += character;
    bytes += size;
  }
  return result;
}

export function safeFileName(name: string): string {
  const base = name.split(/[/\\]/).at(-1) ?? "";
  const cleaned = base
    .normalize("NFC")
    .replace(/\p{Cc}/gu, "_")
    .trim();
  if (cleaned === "" || /^\.+$/.test(cleaned)) return FALLBACK_NAME;
  if (byteLength(cleaned) <= MAX_NAME_BYTES) return cleaned;

  const dot = cleaned.lastIndexOf(".");
  const extension = dot > 0 ? cleaned.slice(dot) : "";
  if (extension === "" || byteLength(extension) > MAX_EXTENSION_BYTES) {
    return truncateToBytes(cleaned, MAX_NAME_BYTES);
  }
  const stem = cleaned.slice(0, dot);
  return (
    truncateToBytes(stem, MAX_NAME_BYTES - byteLength(extension)) + extension
  );
}
