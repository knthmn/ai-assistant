import * as z from "zod";

import { sharedEnv } from "@/shared-env";

const envSchema = z.object({
  LOG_LEVEL: z
    .enum(["trace", "debug", "info", "warn", "error", "fatal"])
    .optional(),
});

export function getServerEnv() {
  const env = envSchema.parse({
    ...process.env,
  });

  return {
    ...env,
    ...sharedEnv,
  };
}
