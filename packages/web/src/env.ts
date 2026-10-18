import * as z from "zod";

import { sharedEnv } from "@/shared-env";

const envSchema = z.object({
  DATA_DIR: z.string().min(1),
  CLAUDE_PATH: z.string().trim().min(1).optional(),
  LOG_LEVEL: z
    .enum(["trace", "debug", "info", "warn", "error", "fatal"])
    .optional(),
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
