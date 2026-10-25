import * as z from "zod";

import { parseEncryptionKey } from "@/server/secrets/encryption";

const envSchema = z.object({
  DATA_DIR: z.string().min(1),
  CLAUDE_PATH: z.string().trim().min(1).optional(),
  LOG_LEVEL: z
    .enum(["trace", "debug", "info", "warn", "error", "fatal"])
    .optional(),
  ORIGIN: z.url({
    protocol: /^https?$/,
    error: "ORIGIN must be set to an http or https URL",
  }),
  SECRETS_ENCRYPTION_KEY: z
    .string({ message: "SECRETS_ENCRYPTION_KEY must be set" })
    .refine((value) => parseEncryptionKey(value) !== undefined, {
      message: "SECRETS_ENCRYPTION_KEY must be a base64-encoded 32-byte key",
    }),
});

export type ServerEnv = ReturnType<typeof getServerEnv>;

export function getServerEnv() {
  return envSchema.parse({
    ...process.env,
  });
}
