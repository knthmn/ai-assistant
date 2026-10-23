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
  provider: ModelProviderId,
  modelId: z.string().min(1).max(200),
  thinkingLevel: ThinkingLevel,
});
export type AgentSelection = z.infer<typeof AgentSelection>;

export const ProviderStatus = z.enum(["none", "apiKey", "chatgpt", "oauth"]);
export type ProviderStatus = z.infer<typeof ProviderStatus>;

export const ModelDto = z.object({
  id: z.string(),
  name: z.string(),
  thinkingLevels: z.array(ThinkingLevel),
});
export type ModelDto = z.infer<typeof ModelDto>;

export const ModelProviderDto = z.object({
  id: ModelProviderId,
  name: z.string(),
  acceptsApiKey: z.boolean(),
  signIn: LoginProviderId.nullable(),
  status: ProviderStatus,
  models: z.array(ModelDto),
});
export type ModelProviderDto = z.infer<typeof ModelProviderDto>;

export const FallbackStatusDto = z.object({
  until: z.iso.datetime(),
  error: z.string(),
});
export type FallbackStatusDto = z.infer<typeof FallbackStatusDto>;

export const ClaudeCodeStatusDto = z.object({
  found: z.boolean(),
  version: z.string().nullable(),
});
export type ClaudeCodeStatusDto = z.infer<typeof ClaudeCodeStatusDto>;

export const ModelSettingsDto = z.object({
  primary: AgentSelection.nullable(),
  fallback: AgentSelection.nullable(),
  ready: z.boolean(),
  fallbackActive: FallbackStatusDto.nullable(),
  providers: z.array(ModelProviderDto),
  options: ProviderOptions,
  claudeCode: ClaudeCodeStatusDto,
});
export type ModelSettingsDto = z.infer<typeof ModelSettingsDto>;

export const ModelStatusDto = z.object({ ready: z.boolean() });
export type ModelStatusDto = z.infer<typeof ModelStatusDto>;

export const SetModelsInput = z.object({
  primary: AgentSelection,
  fallback: AgentSelection.nullable(),
});
export type SetModelsInput = z.infer<typeof SetModelsInput>;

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
