import { isDeepStrictEqual } from "node:util";

import {
  type Api,
  getClientVersion,
  getSupportedThinkingLevels,
  type Model,
} from "@earendil-works/pi-ai";
import {
  requiresToolCallId,
  resolveGoogleThinkingLevel,
  usesGoogleThinkingLevel,
} from "@earendil-works/pi-ai/api/google-shared";
import { CompatSchemasByApi } from "@earendil-works/pi-ai/providers/compat-schema";
import {
  ModelInputLimitsSchema,
  ModelPromptCacheSchema,
} from "@earendil-works/pi-ai/providers/model-schema";
import * as z from "zod";

import { type ModelProviderId, ThinkingLevel } from "@/definitions/models.defn";

const PI_CATALOG_TIMEOUT_MS = 15_000;
export const PI_CATALOG_MAX_BYTES = 4 * 1024 * 1024;
const MAX_ROWS = 4096;

export class PiCatalogError extends Error {}
export class PiCatalogUnsupportedError extends PiCatalogError {}

export type SkippedModel = { id: string; name: string };
export type PiCatalog = {
  models: Model<Api>[];
  skipped: SkippedModel[];
};

type JsonSchema = Parameters<typeof z.fromJSONSchema>[0];
type CompatApi = keyof typeof CompatSchemasByApi;

const compatValidators = new Map<CompatApi, z.ZodType>();

const RESTRICTED_COMPAT = [
  "openRouterRouting",
  "vercelGatewayRouting",
  "allowedFallbackModels",
];

const CatalogModelId = z
  .string()
  .max(200)
  .regex(/^[a-z\d~@][a-z\d._:/@+~-]*$/i);
export const CatalogModelName = z
  .string()
  .trim()
  .min(1)
  .max(200)
  .refine((name) => !/[\p{C}\p{Zl}\p{Zp}]/u.test(name));

const TokenLimit = z.int().positive().max(100_000_000);
const Rate = z.number().nonnegative().max(1_000_000);
const rates = { input: Rate, output: Rate, cacheRead: Rate, cacheWrite: Rate };
const Cost = z.strictObject({
  ...rates,
  imageOutput: Rate.optional(),
  tiers: z
    .array(z.strictObject({ ...rates, inputTokensAbove: TokenLimit }))
    .max(32)
    .optional(),
});
const InputLimits = z.fromJSONSchema(ModelInputLimitsSchema);
const PromptCache = z.fromJSONSchema(ModelPromptCacheSchema);

export const SavedModel = z
  .looseObject({
    id: z.string(),
    name: z.string(),
    provider: z.string(),
    api: z.string(),
    baseUrl: z.string(),
    reasoning: z.boolean(),
    input: z.array(z.enum(["text", "image"])),
    cost: z.looseObject(rates),
    contextWindow: z.number(),
    maxTokens: z.number(),
  })
  .transform((model) => model as unknown as Model<Api>);

const ChatRow = z
  .strictObject({
    type: z.literal("chat").optional(),
    id: CatalogModelId,
    name: CatalogModelName,
    provider: z.string(),
    api: z.string(),
    baseUrl: z.string(),
    headers: z.unknown().optional(),
    reasoning: z.boolean(),
    thinkingLevelMap: z
      .partialRecord(ThinkingLevel, z.string().min(1).max(32).nullable())
      .optional(),
    contextWindow: TokenLimit,
    maxTokens: TokenLimit,
    input: z
      .array(z.enum(["text", "image"]))
      .refine((input) => input.includes("text")),
    cost: Cost,
    inputLimits: InputLimits.optional(),
    promptCache: PromptCache.optional(),
    compat: z.record(z.string(), z.unknown()).optional(),
    samplingParams: z.unknown().optional(),
    samplingParamsByThinkingLevel: z.unknown().optional(),
  })
  .refine((model) => model.maxTokens <= model.contextWindow);

const MetadataRow = z.object({
  id: CatalogModelId,
  name: CatalogModelName,
  provider: z.string(),
  contextWindow: TokenLimit,
  maxTokens: TokenLimit,
  input: ChatRow.shape.input,
  cost: Cost,
  thinkingLevelMap: z.record(z.string(), z.string().nullable()).optional(),
  inputLimits: InputLimits.optional(),
  promptCache: PromptCache.optional(),
  compat: z.record(z.string(), z.unknown()).optional(),
});

export type ModelMetadata = Pick<
  Model<Api>,
  | "id"
  | "name"
  | "input"
  | "cost"
  | "contextWindow"
  | "maxTokens"
  | "thinkingLevelMap"
  | "inputLimits"
  | "promptCache"
  | "compat"
>;

function runsGoogleLevels(model: Model<Api>): boolean {
  try {
    for (const level of getSupportedThinkingLevels(model)) {
      if (level !== "off") {
        resolveGoogleThinkingLevel(
          model as Model<"google-generative-ai">,
          level,
        );
      }
    }
    return true;
  } catch {
    return false;
  }
}

function isCompatApi(api: string): api is CompatApi {
  return Object.hasOwn(CompatSchemasByApi, api);
}

function readCompat(
  model: Model<Api>,
  compat: Record<string, unknown>,
  bundled: readonly Model<Api>[],
): Record<string, unknown> | undefined {
  if (!isCompatApi(model.api)) return undefined;
  const settings = { ...compat };
  if (model.api === "google-generative-ai") {
    const google = model as Model<"google-generative-ai">;
    const { thinkingConfig, requiresToolCallId: toolCallId } = settings;
    if (
      (thinkingConfig !== undefined &&
        thinkingConfig !==
          (usesGoogleThinkingLevel(google) ? "level" : "budget")) ||
      (toolCallId !== undefined && toolCallId !== requiresToolCallId(model.id))
    ) {
      return undefined;
    }
    delete settings["thinkingConfig"];
    delete settings["requiresToolCallId"];
  }
  const schema = CompatSchemasByApi[model.api] as JsonSchema & {
    properties?: Record<string, unknown>;
  };
  const known = schema.properties ?? {};
  for (const [key, value] of Object.entries(settings)) {
    if (!Object.hasOwn(known, key)) return undefined;
    if (
      RESTRICTED_COMPAT.includes(key) &&
      !bundled.some((item) =>
        isDeepStrictEqual(
          (item.compat as Record<string, unknown> | undefined)?.[key],
          value,
        ),
      )
    ) {
      return undefined;
    }
  }
  let validator = compatValidators.get(model.api);
  if (validator === undefined) {
    validator = z.fromJSONSchema(schema);
    compatValidators.set(model.api, validator);
  }
  return validator.safeParse(settings).success ? settings : undefined;
}

export function readCatalogModel(
  value: unknown,
  provider: ModelProviderId,
  bundled: readonly Model<Api>[],
): Model<Api> | undefined {
  const parsed = ChatRow.safeParse(value);
  if (!parsed.success || parsed.data.provider !== provider) return undefined;
  const { compat, samplingParams, samplingParamsByThinkingLevel, ...rest } =
    parsed.data;
  const row = rest.api.startsWith("openai-")
    ? {
        ...rest,
        ...(samplingParams === undefined ? {} : { samplingParams }),
        ...(samplingParamsByThinkingLevel === undefined
          ? {}
          : { samplingParamsByThinkingLevel }),
      }
    : rest;
  const routes = bundled.filter(
    (model) =>
      model.api === row.api &&
      model.baseUrl === row.baseUrl &&
      isDeepStrictEqual(model.headers, row.headers),
  );
  if (routes.length === 0) return undefined;

  const levelValues = new Set<string | null | undefined>([
    undefined,
    null,
    "none",
    ...ThinkingLevel.options,
    ...routes.flatMap((model) => Object.values(model.thinkingLevelMap ?? {})),
  ]);
  if (
    row.api !== "google-generative-ai" &&
    Object.values(row.thinkingLevelMap ?? {}).some(
      (level) => !levelValues.has(level),
    )
  ) {
    return undefined;
  }
  for (const key of [
    "samplingParams",
    "samplingParamsByThinkingLevel",
  ] as const) {
    const value = key in row ? parsed.data[key] : undefined;
    if (
      value !== undefined &&
      !routes.some((model) => isDeepStrictEqual(model[key], value))
    ) {
      return undefined;
    }
  }

  const model = { ...row, type: "chat" } as Model<Api>;
  if (model.api === "google-generative-ai" && !runsGoogleLevels(model)) {
    return undefined;
  }
  if (compat === undefined) return model;
  const settings = readCompat(model, compat, routes);
  return settings === undefined ? undefined : { ...model, compat: settings };
}

function describeSkipped(value: unknown): SkippedModel | undefined {
  if (typeof value !== "object" || value === null || !("id" in value)) {
    return undefined;
  }
  const id = CatalogModelId.safeParse(value.id);
  if (!id.success) return undefined;
  const name = CatalogModelName.safeParse("name" in value ? value.name : null);
  return { id: id.data, name: name.success ? name.data : id.data };
}

function isOtherType(value: unknown): boolean {
  return (
    typeof value === "object" &&
    value !== null &&
    "type" in value &&
    (value.type === "image" || value.type === "classifier")
  );
}

export function readCatalogRows(
  body: unknown,
  provider: ModelProviderId,
  bundled: readonly Model<Api>[],
): PiCatalog {
  if (!Array.isArray(body) || body.length > MAX_ROWS) {
    throw new PiCatalogError("The model list is not valid");
  }
  const rows = (body as unknown[]).filter((row) => !isOtherType(row));
  const models = new Map<string, Model<Api>>();
  const skipped = new Map<string, SkippedModel>();
  for (const row of rows) {
    const model = readCatalogModel(row, provider, bundled);
    if (model !== undefined && !models.has(model.id)) {
      models.set(model.id, model);
      continue;
    }
    const described = describeSkipped(row);
    if (described !== undefined && !models.has(described.id)) {
      skipped.set(described.id, described);
    }
  }
  for (const id of models.keys()) skipped.delete(id);
  if (rows.length > 0 && models.size === 0) {
    throw new PiCatalogError("This app version cannot run any listed model");
  }
  return { models: [...models.values()], skipped: [...skipped.values()] };
}

async function readBody(response: Response): Promise<unknown> {
  const reader = response.body?.getReader();
  if (reader === undefined) throw new PiCatalogError("The answer is empty");
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > PI_CATALOG_MAX_BYTES) {
      await reader.cancel();
      throw new PiCatalogError("The model list is too large");
    }
    chunks.push(value);
  }
  return JSON.parse(Buffer.concat(chunks).toString("utf8")) as unknown;
}

function supportsClient(minimum: string | null): boolean {
  return (
    minimum === null ||
    getClientVersion().localeCompare(minimum, "en", { numeric: true }) >= 0
  );
}

async function fetchRows(provider: ModelProviderId): Promise<unknown> {
  const url = new URL(
    `/api/models/providers/${encodeURIComponent(provider)}`,
    "https://pi.dev",
  );
  url.searchParams.set("types", "chat,image,classifier");
  const response = await fetch(url, {
    headers: {
      accept: "application/json",
      "accept-encoding": "identity",
      "user-agent": `pi/${getClientVersion()}`,
    },
    credentials: "omit",
    redirect: "error",
    signal: AbortSignal.timeout(PI_CATALOG_TIMEOUT_MS),
  });
  const unsupported =
    response.status === 404 ||
    response.status === 501 ||
    !supportsClient(response.headers.get("x-pi-model-catalog-minimum-version"));
  if (unsupported || response.status !== 200) {
    await response.body?.cancel();
    throw unsupported
      ? new PiCatalogUnsupportedError("Refresh is not supported")
      : new PiCatalogError(`The model list answered ${response.status}`);
  }
  return readBody(response);
}

export async function fetchPiCatalog(
  provider: ModelProviderId,
  bundled: readonly Model<Api>[],
): Promise<PiCatalog> {
  return readCatalogRows(await fetchRows(provider), provider, bundled);
}

export async function fetchPiMetadata(provider: ModelProviderId): Promise<{
  models: ModelMetadata[];
  unreadable: ReadonlySet<string>;
}> {
  const body = await fetchRows(provider);
  if (!Array.isArray(body) || body.length > MAX_ROWS) {
    throw new PiCatalogError("The model list is not valid");
  }
  const models: ModelMetadata[] = [];
  const unreadable = new Set<string>();
  for (const row of body as unknown[]) {
    if (isOtherType(row)) continue;
    const parsed = MetadataRow.safeParse(row);
    if (parsed.success && parsed.data.provider === provider) {
      models.push(parsed.data as ModelMetadata);
      continue;
    }
    const described = describeSkipped(row);
    if (described !== undefined) unreadable.add(described.id);
  }
  return { models, unreadable };
}
