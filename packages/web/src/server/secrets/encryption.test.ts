import { randomBytes } from "node:crypto";

import { describe, expect, it } from "vite-plus/test";

import {
  createSecretCipher,
  parseEncryptionKey,
  SecretDecryptionError,
} from "./encryption";

const key = randomBytes(32);
const cipher = createSecretCipher(key);

describe("parseEncryptionKey", () => {
  it("accepts a base64-encoded 32-byte key", () => {
    expect(parseEncryptionKey(key.toString("base64"))?.equals(key)).toBe(true);
  });

  it.each([
    ["an empty value", ""],
    ["a short key", randomBytes(16).toString("base64")],
    ["a long key", randomBytes(48).toString("base64")],
    ["base64url", "-".repeat(43) + "="],
    ["surrounding space", ` ${key.toString("base64")}`],
    ["missing padding", key.toString("base64").replace(/=$/, "")],
  ])("rejects %s", (_, value) => {
    expect(parseEncryptionKey(value)).toBeUndefined();
  });
});

describe("createSecretCipher", () => {
  it("round-trips a value and uses a fresh nonce for each write", () => {
    const first = cipher.encrypt("token value", "id\0name");
    const second = cipher.encrypt("token value", "id\0name");

    expect(first).not.toBe(second);
    expect(first).not.toContain("token value");
    expect(cipher.decrypt(first, "id\0name")).toBe("token value");
    expect(cipher.decrypt(second, "id\0name")).toBe("token value");
  });

  it("keeps whitespace and Unicode exactly", () => {
    const value = "  pässwörd 🔑\n";
    expect(cipher.decrypt(cipher.encrypt(value, "a"), "a")).toBe(value);
  });

  it("rejects a wrong key, another identity and changed data", () => {
    const payload = cipher.encrypt("token value", "a");
    const [version, nonce, ciphertext, tag] = payload.split(".");
    const flipped = Buffer.from(ciphertext ?? "", "base64");
    flipped[0] = (flipped[0] ?? 0) ^ 1;

    for (const attempt of [
      () => createSecretCipher(randomBytes(32)).decrypt(payload, "a"),
      () => cipher.decrypt(payload, "b"),
      () =>
        cipher.decrypt(
          [version, nonce, flipped.toString("base64"), tag].join("."),
          "a",
        ),
      () => cipher.decrypt(payload.replace(/^v1/, "v2"), "a"),
      () => cipher.decrypt("v1.x.y", "a"),
    ]) {
      expect(attempt).toThrow(SecretDecryptionError);
    }
  });

  it("does not put the value in a decryption error", () => {
    const payload = cipher.encrypt("very-private", "a");
    try {
      cipher.decrypt(payload, "b");
    } catch (error) {
      expect(String(error)).not.toContain("very-private");
      expect(JSON.stringify(error)).not.toContain("very-private");
    }
  });
});
