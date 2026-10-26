const BASE = "http://app.invalid";

export function isAppPath(value: string): boolean {
  if (!value.startsWith("/")) return false;
  try {
    return new URL(value, BASE).origin === BASE;
  } catch {
    return false;
  }
}
