import * as z from "zod";

import { parseEncryptionKey } from "@/server/secrets/encryption";
import { sharedEnv } from "@/shared-env";

const envSchema = z.object({
  DATA_DIR: z.string().min(1),
  CLAUDE_PATH: z.string().trim().min(1).optional(),
  LOG_LEVEL: z
    .enum(["trace", "debug", "info", "warn", "error", "fatal"])
    .optional(),
  SECRETS_ENCRYPTION_KEY: z
    .string({ message: "SECRETS_ENCRYPTION_KEY must be set" })
    .refine((value) => parseEncryptionKey(value) !== undefined, {
      message: "SECRETS_ENCRYPTION_KEY must be a base64-encoded 32-byte key",
    }),
});

export type ServerEnv = ReturnType<typeof getServerEnv>;

export function getServerEnv() {
  const env = envSchema.parse({
    ...process.env,
  });

  return {
    ...env,
    ...sharedEnv,
  };
}
