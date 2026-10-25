import { existsSync, readFileSync, writeFileSync } from "node:fs";

import * as z from "zod";

import type { Paths } from "@/server/paths";

export const MAX_KEEP_AWAKE_MINUTES_LIMIT = 10_080;

const sandboxConfigSchema = z
  .object({
    memory: z.string().min(1).default("2G"),
    cpus: z.int().min(1).default(2),
    diskSize: z.string().min(1).default("16G"),
    idleStopSeconds: z.int().min(1).default(21_600),
    maxKeepAwakeMinutes: z
      .int()
      .min(1)
      .max(MAX_KEEP_AWAKE_MINUTES_LIMIT)
      .default(1440),
    allowSoftwareEmulation: z.boolean().default(false),
  })
  .strict();

export type SandboxConfig = z.infer<typeof sandboxConfigSchema>;

export const configSchema = z
  .object({
    sandbox: sandboxConfigSchema.prefault({}),
  })
  .strict();

export type Config = z.infer<typeof configSchema>;

export function loadConfig(paths: Pick<Paths, "configFile">): Config {
  const file = paths.configFile;

  if (!existsSync(file)) {
    const defaults = configSchema.parse({});
    writeFileSync(file, `${JSON.stringify(defaults, null, 2)}\n`, {
      flag: "wx",
      mode: 0o600,
    });
    return defaults;
  }

  const text = readFileSync(file, "utf8");
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch (error) {
    throw new Error(`Config file ${file} is not valid JSON`, {
      cause: error,
    });
  }

  const result = configSchema.safeParse(value);
  if (!result.success) {
    throw new Error(
      `Config file ${file} is invalid:\n${z.prettifyError(result.error)}`,
    );
  }

  return result.data;
}
