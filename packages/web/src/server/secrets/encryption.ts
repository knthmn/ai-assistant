import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

const ALGORITHM = "aes-256-gcm";
const VERSION = "v1";
export const KEY_BYTES = 32;
const NONCE_BYTES = 12;
const TAG_BYTES = 16;
const BASE64 = /^[A-Za-z0-9+/]+={0,2}$/;

export type SecretCipher = {
  encrypt(plaintext: string, identity: string): string;
  decrypt(payload: string, identity: string): string;
};

export class SecretDecryptionError extends Error {
  constructor() {
    super("Could not decrypt a stored secret");
    this.name = "SecretDecryptionError";
  }
}

export function parseEncryptionKey(encoded: string): Buffer | undefined {
  if (!BASE64.test(encoded)) return undefined;
  const key = Buffer.from(encoded, "base64");
  if (key.length !== KEY_BYTES || key.toString("base64") !== encoded) {
    return undefined;
  }
  return key;
}

function additionalData(identity: string): Buffer {
  return Buffer.from(`ai-assistant/secret/${VERSION}\0${identity}`, "utf8");
}

export function createSecretCipher(key: Buffer): SecretCipher {
  if (key.length !== KEY_BYTES) {
    throw new Error("The secret encryption key must be 32 bytes");
  }
  const secretKey = Buffer.from(key);

  return {
    encrypt(plaintext, identity) {
      const nonce = randomBytes(NONCE_BYTES);
      const cipher = createCipheriv(ALGORITHM, secretKey, nonce, {
        authTagLength: TAG_BYTES,
      });
      cipher.setAAD(additionalData(identity));
      const ciphertext = Buffer.concat([
        cipher.update(plaintext, "utf8"),
        cipher.final(),
      ]);
      return [
        VERSION,
        nonce.toString("base64"),
        ciphertext.toString("base64"),
        cipher.getAuthTag().toString("base64"),
      ].join(".");
    },
    decrypt(payload, identity) {
      const parts = payload.split(".");
      if (parts.length !== 4 || parts[0] !== VERSION) {
        throw new SecretDecryptionError();
      }
      const [, nonceText = "", ciphertextText = "", tagText = ""] = parts;
      const nonce = Buffer.from(nonceText, "base64");
      const tag = Buffer.from(tagText, "base64");
      if (nonce.length !== NONCE_BYTES || tag.length !== TAG_BYTES) {
        throw new SecretDecryptionError();
      }
      try {
        const decipher = createDecipheriv(ALGORITHM, secretKey, nonce, {
          authTagLength: TAG_BYTES,
        });
        decipher.setAAD(additionalData(identity));
        decipher.setAuthTag(tag);
        return Buffer.concat([
          decipher.update(Buffer.from(ciphertextText, "base64")),
          decipher.final(),
        ]).toString("utf8");
      } catch {
        throw new SecretDecryptionError();
      }
    },
  };
}
