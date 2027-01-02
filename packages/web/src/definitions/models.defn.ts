import * as z from "zod";

export const ModelProviderId = z.enum([
  "claude-code",
  "anthropic",
  "openai",
  "openai-codex",
  "openrouter",
  "google",
  "deepseek",
  "moonshotai",
  "zai",
  "minimax",
  "mistral",
  "xai",
  "groq",
  "cerebras",
  "together",
  "fireworks",
]);
export type ModelProviderId = z.infer<typeof ModelProviderId>;

export const ENDPOINTS_MAX = 20;
export const ENDPOINT_MODELS_MAX = 200;
export const ENDPOINT_NAME_MAX_LENGTH = 60;
export const ENDPOINT_CONTEXT_WINDOW_MIN = 1024;
export const ENDPOINT_CONTEXT_WINDOW_MAX = 10_000_000;
export const ENDPOINT_DEFAULT_CONTEXT_WINDOW = 32_768;
export const ENDPOINT_DEFAULT_MAX_TOKENS = 8192;

export const CustomEndpointId = z.templateLiteral([
  "custom-",
  z.string().regex(/^[a-z0-9]{8}$/),
]);
export type CustomEndpointId = z.infer<typeof CustomEndpointId>;

export const ProviderRef = z.union([ModelProviderId, CustomEndpointId]);
export type ProviderRef = z.infer<typeof ProviderRef>;

export function isCatalogProviderId(id: string): id is ModelProviderId {
  return ModelProviderId.safeParse(id).success;
}

export function isCustomEndpointId(id: string): id is CustomEndpointId {
  return CustomEndpointId.safeParse(id).success;
}

export const EndpointBaseUrl = z
  .string()
  .trim()
  .max(2000)
  .refine((value) => {
    if (!URL.canParse(value)) return false;
    const url = new URL(value);
    // bearer:disable javascript_lang_observable_timing
    return (
      (url.protocol === "http:" || url.protocol === "https:") &&
      url.username === "" &&
      url.password === "" &&
      url.search === "" &&
      url.hash === "" &&
      !value.includes("?") &&
      !value.includes("#")
    );
  })
  .transform((value) => value.replace(/\/+$/, ""));

export function isSameEndpointOrigin(a: string, b: string): boolean {
  return (
    URL.canParse(a) &&
    URL.canParse(b) &&
    new URL(a).origin === new URL(b).origin
  );
}

export const endpointErrorTypes = [
  "MODEL_SETTINGS_UNAVAILABLE",
  "ENDPOINT_NOT_FOUND",
  "DUPLICATE_NAME",
  "TOO_MANY_ENDPOINTS",
] as const;
export type EndpointErrorType = (typeof endpointErrorTypes)[number];

export const ENDPOINT_MODEL_ID_MAX_LENGTH = 200;
export const ENDPOINT_MODEL_NAME_MAX_LENGTH = 200;
export const ENDPOINT_KEY_MAX_LENGTH = 10_000;

export const EndpointModel = z
  .object({
    id: z.string().trim().min(1).max(ENDPOINT_MODEL_ID_MAX_LENGTH),
    name: z.string().trim().min(1).max(ENDPOINT_MODEL_NAME_MAX_LENGTH),
    contextWindow: z
      .int()
      .min(ENDPOINT_CONTEXT_WINDOW_MIN)
      .max(ENDPOINT_CONTEXT_WINDOW_MAX),
    maxTokens: z.int().min(1).max(ENDPOINT_CONTEXT_WINDOW_MAX),
    images: z.boolean(),
    reasoning: z.boolean(),
  })
  .refine((model) => model.maxTokens <= model.contextWindow, {
    path: ["maxTokens"],
  });
export type EndpointModel = z.infer<typeof EndpointModel>;

const EndpointModels = z
  .array(EndpointModel)
  .min(1)
  .max(ENDPOINT_MODELS_MAX)
  .refine(
    (models) => new Set(models.map((model) => model.id)).size === models.length,
  );

export const EndpointConfig = z.object({
  name: z.string().trim().min(1).max(ENDPOINT_NAME_MAX_LENGTH),
  baseUrl: EndpointBaseUrl,
  models: EndpointModels,
});
export type EndpointConfig = z.infer<typeof EndpointConfig>;

export const Endpoint = EndpointConfig.extend({ id: CustomEndpointId });
export type Endpoint = z.infer<typeof Endpoint>;

export const EndpointDraft = EndpointConfig.extend({
  id: CustomEndpointId.optional(),
  key: z.string().trim().min(1).max(ENDPOINT_KEY_MAX_LENGTH).optional(),
  clearKey: z.boolean().optional(),
});
export type EndpointDraft = z.infer<typeof EndpointDraft>;

export const EndpointRemoveInput = z.object({ id: CustomEndpointId });

export const EndpointModelListInput = z.object({
  baseUrl: EndpointBaseUrl,
  key: z.string().trim().min(1).max(ENDPOINT_KEY_MAX_LENGTH).optional(),
  id: CustomEndpointId.optional(),
});
export type EndpointModelListInput = z.infer<typeof EndpointModelListInput>;

export const EndpointModelListDto = z.discriminatedUnion("ok", [
  z.object({ ok: z.literal(true), ids: z.array(z.string()) }),
  z.object({ ok: z.literal(false), message: z.string() }),
]);
export type EndpointModelListDto = z.infer<typeof EndpointModelListDto>;

export const LoginProviderId = z.enum([
  "claude-code",
  "openai",
  "openai-codex",
]);
export type LoginProviderId = z.infer<typeof LoginProviderId>;

export const ThinkingLevel = z.enum([
  "off",
  "minimal",
  "low",
  "medium",
  "high",
  "xhigh",
  "max",
]);
export type ThinkingLevel = z.infer<typeof ThinkingLevel>;

export const OpenRouterRegion = z.enum(["global", "eu", "us"]);
export const OpenAIRegion = z.enum(["global", "us", "eu"]);
export const AnthropicInferenceGeo = z.enum(["global", "us"]);

export const ProviderOptions = z.object({
  openrouter: z.object({
    region: OpenRouterRegion,
    zdr: z.boolean(),
    denyDataCollection: z.boolean(),
  }),
  anthropic: z.object({ inferenceGeo: AnthropicInferenceGeo }),
  openai: z.object({ region: OpenAIRegion }),
});
export type ProviderOptions = z.infer<typeof ProviderOptions>;

export const ProviderOptionsInput = z.union([
  ProviderOptions.shape.openrouter,
  ProviderOptions.shape.anthropic,
  ProviderOptions.shape.openai,
]);
export type ProviderOptionsInput = z.infer<typeof ProviderOptionsInput>;

export const AgentSelection = z.object({
  provider: ProviderRef,
  modelId: z.string().min(1).max(200),
  thinkingLevel: ThinkingLevel,
});
export type AgentSelection = z.infer<typeof AgentSelection>;

export const ModelTier = z.enum(["small", "medium", "large"]);
export type ModelTier = z.infer<typeof ModelTier>;

export const ModelChoice = z.enum(["assistant", ...ModelTier.options]);
export type ModelChoice = z.infer<typeof ModelChoice>;

export const TierSlot = z.object({
  primary: AgentSelection,
  fallback: AgentSelection.optional(),
});
export type TierSlot = z.infer<typeof TierSlot>;

export const ProviderStatus = z.enum([
  "none",
  "apiKey",
  "noKey",
  "chatgpt",
  "oauth",
]);
export type ProviderStatus = z.infer<typeof ProviderStatus>;

export const ModelDto = z.object({
  id: z.string(),
  name: z.string(),
  thinkingLevels: z.array(ThinkingLevel),
});
export type ModelDto = z.infer<typeof ModelDto>;

export const CATALOG_NAMES_MAX = 100;

export const CatalogNamesDto = z.object({
  count: z.number(),
  names: z.array(z.string()),
});
export type CatalogNamesDto = z.infer<typeof CatalogNamesDto>;

export const CatalogFailureType = z.enum([
  "failed",
  "missingCli",
  "signIn",
  "signInChanged",
  "unsupported",
]);
export type CatalogFailureType = z.infer<typeof CatalogFailureType>;

export const ModelCatalogDto = z.object({
  source: z.enum(["pi", "claude"]),
  checking: z.boolean(),
  checkedAt: z.iso.datetime().nullable(),
  empty: z.boolean(),
  added: CatalogNamesDto,
  skipped: CatalogNamesDto,
  incomplete: CatalogNamesDto,
  failure: z
    .object({ type: CatalogFailureType, at: z.iso.datetime() })
    .nullable(),
});
export type ModelCatalogDto = z.infer<typeof ModelCatalogDto>;

export const SelectionIssue = z.union([
  z.object({ state: z.literal("kept"), reason: z.literal("unlisted") }),
  z.object({ state: z.literal("kept"), reason: z.literal("levelRemoved") }),
  z.object({
    state: z.literal("blocked"),
    reason: z.literal("levelRemoved"),
  }),
  z.object({
    state: z.literal("blocked"),
    reason: z.literal("aliasMoved"),
    alias: z.string(),
    newModel: z.string(),
  }),
  z.object({
    state: z.literal("blocked"),
    reason: z.literal("aliasUnlisted"),
    alias: z.string(),
  }),
]);
export type SelectionIssue = z.infer<typeof SelectionIssue>;

export const SelectionStatusDto = z.object({
  selection: AgentSelection,
  modelName: z.string(),
  available: z.boolean(),
  issue: SelectionIssue.nullable(),
});
export type SelectionStatusDto = z.infer<typeof SelectionStatusDto>;

export const CatalogRefreshDto = z.object({
  running: z.boolean(),
  checked: z.number(),
  total: z.number(),
});
export type CatalogRefreshDto = z.infer<typeof CatalogRefreshDto>;

export const ModelProviderDto = z.object({
  id: ProviderRef,
  endpoint: EndpointConfig.nullable(),
  name: z.string(),
  acceptsApiKey: z.boolean(),
  signIn: LoginProviderId.nullable(),
  status: ProviderStatus,
  models: z.array(ModelDto),
  catalog: ModelCatalogDto.nullable(),
});
export type ModelProviderDto = z.infer<typeof ModelProviderDto>;

export const FallbackStatusDto = z.object({
  tier: ModelChoice,
  until: z.iso.datetime(),
  error: z.string(),
});
export type FallbackStatusDto = z.infer<typeof FallbackStatusDto>;

export const ClaudeCodeStatusDto = z.object({
  found: z.boolean(),
  version: z.string().nullable(),
});
export type ClaudeCodeStatusDto = z.infer<typeof ClaudeCodeStatusDto>;

export const TierSlotDto = z.object({
  primary: AgentSelection,
  fallback: AgentSelection.nullable(),
});
export type TierSlotDto = z.infer<typeof TierSlotDto>;

export const ModelSettingsDto = z.object({
  tiers: z.object({
    assistant: TierSlotDto.nullable(),
    small: TierSlotDto.nullable(),
    medium: TierSlotDto.nullable(),
    large: TierSlotDto.nullable(),
  }),
  ready: z.boolean(),
  fallbackActive: z.array(FallbackStatusDto),
  providers: z.array(ModelProviderDto),
  selections: z.array(SelectionStatusDto),
  catalogRefresh: CatalogRefreshDto,
  options: ProviderOptions,
  claudeCode: ClaudeCodeStatusDto,
});
export type ModelSettingsDto = z.infer<typeof ModelSettingsDto>;

export const ModelStatusDto = z.object({ ready: z.boolean() });
export type ModelStatusDto = z.infer<typeof ModelStatusDto>;

export const TierSlotRole = z.enum(["primary", "fallback"]);
export type TierSlotRole = z.infer<typeof TierSlotRole>;

export const TierSlotSetInput = z.object({
  tier: ModelChoice,
  role: TierSlotRole,
  selection: AgentSelection.nullable(),
});
export type TierSlotSetInput = z.infer<typeof TierSlotSetInput>;

export const ProviderDraft = z.object({
  provider: ModelProviderId,
  key: z.string().trim().min(1).max(10_000).optional(),
  options: ProviderOptionsInput.optional(),
});
export type ProviderDraft = z.infer<typeof ProviderDraft>;

export const RemoveProviderInput = z.object({ provider: ModelProviderId });

export const ProviderTestDto = z.discriminatedUnion("ok", [
  z.object({
    ok: z.literal(true),
    model: z.string(),
    durationMs: z.number(),
  }),
  z.object({
    ok: z.literal(false),
    model: z.string().nullable(),
    message: z.string(),
  }),
]);
export type ProviderTestDto = z.infer<typeof ProviderTestDto>;

export const LoginMethod = z.enum(["browser", "deviceCode", "copyCode"]);
export type LoginMethod = z.infer<typeof LoginMethod>;

export const ModelLoginInput = z.object({
  provider: LoginProviderId,
  method: LoginMethod.default("browser"),
});

export const ModelLoginEvent = z.discriminatedUnion("type", [
  z.object({ type: z.literal("started"), flowId: z.string() }),
  z.object({
    type: z.literal("authUrl"),
    url: z.string(),
  }),
  z.object({
    type: z.literal("deviceCode"),
    userCode: z.string(),
    verificationUri: z.string(),
  }),
  z.object({ type: z.literal("codeRequested") }),
  z.object({ type: z.literal("progress") }),
  z.object({ type: z.literal("done") }),
  z.object({ type: z.literal("failed"), message: z.string() }),
]);
export type ModelLoginEvent = z.infer<typeof ModelLoginEvent>;

export const AnswerLoginInput = z.object({
  flowId: z.string().min(1).max(100),
  value: z.string().trim().min(1).max(10_000),
});
export type AnswerLoginInput = z.infer<typeof AnswerLoginInput>;
