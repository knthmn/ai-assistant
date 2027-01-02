import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";

import * as z from "zod";

import {
  type AgentSelection,
  Endpoint,
  ENDPOINTS_MAX,
  ProviderOptions,
  TierSlot,
} from "@/definitions/models.defn";
import { writeJsonFile } from "@/server/models/writeJsonFile";

export const DEFAULT_PROVIDER_OPTIONS: ProviderOptions = {
  openrouter: { region: "global", zdr: true, denyDataCollection: true },
  anthropic: { inferenceGeo: "global" },
  openai: { region: "global" },
};

const StoredTierSlot = TierSlot.strict();

const CurrentModelSettings = z.strictObject({
  tiers: z
    .strictObject({
      assistant: StoredTierSlot.optional(),
      small: StoredTierSlot.optional(),
      medium: StoredTierSlot.optional(),
      large: StoredTierSlot.optional(),
    })
    .default({}),
  hostId: z.uuid().optional(),
  endpoints: z
    .array(Endpoint)
    .max(ENDPOINTS_MAX)
    .refine(
      (endpoints) =>
        new Set(endpoints.map((endpoint) => endpoint.id)).size ===
          endpoints.length &&
        new Set(endpoints.map((endpoint) => endpoint.name.toLowerCase()))
          .size === endpoints.length,
    )
    .default([]),
  providers: z.strictObject({
    openrouter: ProviderOptions.shape.openrouter
      .strict()
      .default(DEFAULT_PROVIDER_OPTIONS.openrouter),
    anthropic: ProviderOptions.shape.anthropic
      .strict()
      .default(DEFAULT_PROVIDER_OPTIONS.anthropic),
    openai: ProviderOptions.shape.openai
      .strict()
      .default(DEFAULT_PROVIDER_OPTIONS.openai),
  }),
});

function fromLegacy(value: unknown): unknown {
  if (typeof value !== "object" || value === null || "tiers" in value) {
    return value;
  }
  if (!("primary" in value) && !("fallback" in value)) return value;
  const { primary, fallback, ...rest } = value as Record<string, unknown>;
  return {
    ...rest,
    tiers:
      primary === undefined
        ? {}
        : {
            medium: {
              primary,
              ...(fallback === undefined ? {} : { fallback }),
            },
          },
  };
}

const StoredModelSettings = z.preprocess(fromLegacy, CurrentModelSettings);
export type ModelSettings = z.infer<typeof CurrentModelSettings>;

export function settingsSelections(
  settings: Pick<ModelSettings, "tiers">,
): AgentSelection[] {
  return Object.values(settings.tiers).flatMap((slot) =>
    slot === undefined
      ? []
      : [slot.primary, ...(slot.fallback === undefined ? [] : [slot.fallback])],
  );
}

export class ModelSettingsStore {
  readonly #file: string;
  #cached: ModelSettings | undefined;

  constructor(file: string) {
    this.#file = file;
  }

  read(): ModelSettings {
    this.#cached ??= this.#load();
    return this.#cached;
  }

  update(change: (current: ModelSettings) => ModelSettings): ModelSettings {
    const next = StoredModelSettings.parse(change(this.#load()));
    this.#save(next);
    this.#cached = next;
    return next;
  }

  hostId(): string {
    const current = this.read().hostId;
    if (current !== undefined) return current;
    return this.update((settings) => ({
      ...settings,
      hostId: settings.hostId ?? randomUUID(),
    })).hostId as string;
  }

  #load(): ModelSettings {
    let text: string;
    try {
      text = readFileSync(this.#file, "utf8");
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") {
        return StoredModelSettings.parse({ providers: {} });
      }
      throw error;
    }
    return StoredModelSettings.parse(JSON.parse(text));
  }

  #save(settings: ModelSettings) {
    writeJsonFile(this.#file, settings);
  }
}
