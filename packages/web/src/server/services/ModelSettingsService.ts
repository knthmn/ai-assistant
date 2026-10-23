import { rm } from "node:fs/promises";

import {
  type Api,
  getSupportedThinkingLevels,
  type Model,
} from "@earendil-works/pi-ai";
import { err, ok, type Result } from "neverthrow";

import {
  type AgentSelection,
  type ClaudeCodeStatusDto,
  LoginProviderId,
  ModelProviderId,
  type ModelProviderDto,
  type ModelSettingsDto,
  ProviderOptions,
  type ProviderDraft,
  type ProviderStatus,
  type ProviderTestDto,
  type SetModelsInput,
  type ThinkingLevel,
} from "@/definitions/models.defn";
import type { Cradle } from "@/server/cradle";
import { PROVIDERS } from "@/server/models/catalog";
import { claudeCodeStatus } from "@/server/models/claudeCodeStatus";
import { createAgentModels } from "@/server/models/ModelRuntime";
import {
  DEFAULT_PROVIDER_OPTIONS,
  type ModelSettings,
} from "@/server/models/ModelSettingsStore";

const TEST_PROMPT = "Reply with the word OK.";
const TEST_TIMEOUT_MS = 60_000;
const TEST_MESSAGE_MAX_LENGTH = 500;
const CLAUDE_STATUS_TTL_MS = 60_000;

export type ModelSettingsError = { type: "MODEL_SETTINGS_UNAVAILABLE" };
export type SetModelsError =
  | ModelSettingsError
  | { type: "MODEL_NOT_FOUND" }
  | { type: "UNSUPPORTED_THINKING_LEVEL" }
  | { type: "SAME_FALLBACK" };
export type ProviderDraftError =
  | ModelSettingsError
  | { type: "API_KEY_NOT_SUPPORTED" }
  | { type: "INVALID_OPTIONS" };

type OptionsProvider = keyof ProviderOptions;

function hasOptions(provider: ModelProviderId): provider is OptionsProvider {
  return provider in DEFAULT_PROVIDER_OPTIONS;
}

export class ModelSettingsService {
  #claudeStatus:
    | { expires: number; status: Promise<ClaudeCodeStatusDto> }
    | undefined;

  constructor(private deps: Cradle) {}

  public async get(): Promise<Result<ModelSettingsDto, ModelSettingsError>> {
    const settings = this.#read();
    if (settings.isErr()) return err(settings.error);
    const statuses = await this.#statuses();
    if (statuses.isErr()) return err(statuses.error);

    const { primary, fallback, providers: options } = settings.value;
    const active = this.deps.modelRuntime.fallback.current(Date.now());
    return ok({
      primary: primary ?? null,
      fallback: fallback ?? null,
      ready: this.#isUsable(primary, statuses.value),
      fallbackActive:
        active === undefined
          ? null
          : {
              until: new Date(active.until).toISOString(),
              error: this.deps.redactor.redact(active.error),
            },
      providers: ModelProviderId.options.map((id) =>
        this.#providerDto(id, statuses.value.get(id) ?? "none"),
      ),
      options,
      claudeCode: await this.#claudeCodeStatus(),
    });
  }

  #claudeCodeStatus(): Promise<ClaudeCodeStatusDto> {
    const now = Date.now();
    if (this.#claudeStatus === undefined || this.#claudeStatus.expires < now) {
      this.#claudeStatus = {
        expires: now + CLAUDE_STATUS_TTL_MS,
        status: claudeCodeStatus(this.deps.modelRuntime.claude.command),
      };
    }
    return this.#claudeStatus.status;
  }

  public async isReady(): Promise<boolean> {
    const settings = this.#read();
    const statuses = await this.#statuses();
    if (settings.isErr() || statuses.isErr()) return false;
    return this.#isUsable(settings.value.primary, statuses.value);
  }

  public async setModels(
    input: SetModelsInput,
  ): Promise<Result<ModelSettingsDto, SetModelsError>> {
    for (const selection of [input.primary, input.fallback]) {
      if (selection === null) continue;
      const checked = this.#check(selection);
      if (checked.isErr()) return err(checked.error);
    }
    if (
      input.fallback !== null &&
      input.fallback.provider === input.primary.provider &&
      input.fallback.modelId === input.primary.modelId
    ) {
      return err({ type: "SAME_FALLBACK" });
    }
    const written = this.#update((settings) => {
      const { fallback: _fallback, ...rest } = settings;
      return {
        ...rest,
        primary: input.primary,
        ...(input.fallback === null ? {} : { fallback: input.fallback }),
      };
    });
    if (written.isErr()) return err(written.error);
    this.deps.modelRuntime.fallback.clear();
    await this.deps.agent.configureModel(input.primary);
    return this.get();
  }

  public async saveProvider(
    draft: ProviderDraft,
  ): Promise<Result<ModelSettingsDto, ProviderDraftError>> {
    const options = this.#draftOptions(draft);
    if (options.isErr()) return err(options.error);
    if (draft.key !== undefined && !PROVIDERS[draft.provider].apiKey) {
      return err({ type: "API_KEY_NOT_SUPPORTED" });
    }
    if (draft.key !== undefined) {
      const key = draft.key;
      try {
        await this.deps.modelRuntime.credentials.modify(draft.provider, () =>
          Promise.resolve({ type: "api_key", key }),
        );
      } catch {
        return err({ type: "MODEL_SETTINGS_UNAVAILABLE" });
      }
    }
    const written = this.#update((settings) => ({
      ...settings,
      providers: options.value,
    }));
    if (written.isErr()) return err(written.error);
    this.deps.modelRuntime.fallback.clear();
    return this.get();
  }

  public async removeProvider(
    provider: ModelProviderId,
  ): Promise<Result<ModelSettingsDto, ModelSettingsError>> {
    try {
      await this.deps.modelRuntime.credentials.delete(provider);
      if (provider === "claude-code") {
        await rm(this.deps.modelRuntime.claude.configDir, {
          recursive: true,
          force: true,
        });
      }
    } catch {
      return err({ type: "MODEL_SETTINGS_UNAVAILABLE" });
    }
    if (hasOptions(provider)) {
      const written = this.#update((settings) => ({
        ...settings,
        providers: {
          ...settings.providers,
          [provider]: DEFAULT_PROVIDER_OPTIONS[provider],
        },
      }));
      if (written.isErr()) return err(written.error);
    }
    return this.get();
  }

  public async testProvider(
    draft: ProviderDraft,
  ): Promise<Result<ProviderTestDto, ProviderDraftError>> {
    const options = this.#draftOptions(draft);
    if (options.isErr()) return err(options.error);
    if (draft.key !== undefined && !PROVIDERS[draft.provider].apiKey) {
      return err({ type: "API_KEY_NOT_SUPPORTED" });
    }
    const settings = this.#read();
    if (settings.isErr()) return err(settings.error);
    const model = this.#testModel(draft.provider, settings.value);
    if (model === undefined) {
      return ok({
        ok: false,
        model: null,
        message: "The provider has no model to test with.",
      });
    }

    const snapshot: ModelSettings = {
      ...settings.value,
      providers: options.value,
    };
    const models = createAgentModels(
      this.deps.modelRuntime.credentials,
      { read: () => snapshot },
      this.deps.modelRuntime.claude,
    );
    const started = Date.now();
    let message;
    try {
      message = await models.completeSimple(
        model,
        {
          messages: [
            { role: "user", content: TEST_PROMPT, timestamp: started },
          ],
        },
        {
          ...(draft.key === undefined ? {} : { apiKey: draft.key }),
          maxRetries: 0,
          signal: AbortSignal.timeout(TEST_TIMEOUT_MS),
        },
      );
    } catch (error) {
      return ok({
        ok: false,
        model: model.name,
        message: this.#testMessage(error, draft.key),
      });
    }
    if (message.stopReason === "error" || message.stopReason === "aborted") {
      return ok({
        ok: false,
        model: model.name,
        message: this.#testMessage(
          message.errorMessage ?? "The request failed.",
          draft.key,
        ),
      });
    }
    return ok({
      ok: true,
      model: model.name,
      durationMs: Date.now() - started,
    });
  }

  #testMessage(error: unknown, key: string | undefined) {
    const text = error instanceof Error ? error.message : String(error);
    const withoutKey = key === undefined ? text : text.replaceAll(key, "[key]");
    return this.deps.redactor
      .redact(withoutKey)
      .slice(0, TEST_MESSAGE_MAX_LENGTH);
  }

  #testModel(
    provider: ModelProviderId,
    settings: ModelSettings,
  ): Model<Api> | undefined {
    const { models } = this.deps.modelRuntime;
    for (const selection of [settings.primary, settings.fallback]) {
      if (selection?.provider !== provider) continue;
      const model = models.getModel(selection.provider, selection.modelId);
      if (model !== undefined) return model;
    }
    return models
      .getModels(provider)
      .filter(
        (model) => !model.id.includes(":") && model.input.includes("text"),
      )
      .sort(
        (a, b) =>
          a.cost.input + a.cost.output - (b.cost.input + b.cost.output) ||
          a.id.localeCompare(b.id),
      )[0];
  }

  #draftOptions(
    draft: ProviderDraft,
  ): Result<ModelSettings["providers"], ProviderDraftError> {
    const settings = this.#read();
    if (settings.isErr()) return err(settings.error);
    const current = settings.value.providers;
    if (draft.options === undefined) return ok(current);
    if (!hasOptions(draft.provider)) return err({ type: "INVALID_OPTIONS" });
    const parsed = ProviderOptions.shape[draft.provider]
      .strict()
      .safeParse(draft.options);
    if (!parsed.success) return err({ type: "INVALID_OPTIONS" });
    return ok({ ...current, [draft.provider]: parsed.data });
  }

  #check(selection: AgentSelection): Result<void, SetModelsError> {
    const model = this.deps.modelRuntime.models.getModel(
      selection.provider,
      selection.modelId,
    );
    if (model === undefined) return err({ type: "MODEL_NOT_FOUND" });
    if (!thinkingLevels(model).includes(selection.thinkingLevel)) {
      return err({ type: "UNSUPPORTED_THINKING_LEVEL" });
    }
    return ok(undefined);
  }

  #providerDto(id: ModelProviderId, status: ProviderStatus): ModelProviderDto {
    const provider = this.deps.modelRuntime.models.getProvider(id);
    const login = LoginProviderId.safeParse(id);
    return {
      id,
      name: provider?.name ?? id,
      acceptsApiKey: PROVIDERS[id].apiKey,
      signIn: PROVIDERS[id].oauth && login.success ? login.data : null,
      status,
      models: this.deps.modelRuntime.models
        .getModels(id)
        .map((model) => ({
          id: model.id,
          name: model.name,
          thinkingLevels: thinkingLevels(model),
        }))
        .sort((a, b) => a.name.localeCompare(b.name)),
    };
  }

  #isUsable(
    selection: AgentSelection | undefined,
    statuses: ReadonlyMap<ModelProviderId, ProviderStatus>,
  ): boolean {
    if (selection === undefined) return false;
    return (
      (statuses.get(selection.provider) ?? "none") !== "none" &&
      this.deps.modelRuntime.models.getModel(
        selection.provider,
        selection.modelId,
      ) !== undefined
    );
  }

  async #statuses(): Promise<
    Result<ReadonlyMap<ModelProviderId, ProviderStatus>, ModelSettingsError>
  > {
    try {
      const stored = await this.deps.modelRuntime.credentials.list();
      const statuses = new Map<ModelProviderId, ProviderStatus>();
      for (const { providerId, type } of stored) {
        const id = ModelProviderId.safeParse(providerId);
        if (!id.success) continue;
        statuses.set(id.data, status(id.data, type));
      }
      return ok(statuses);
    } catch {
      return err({ type: "MODEL_SETTINGS_UNAVAILABLE" });
    }
  }

  #read(): Result<ModelSettings, ModelSettingsError> {
    try {
      return ok(this.deps.modelRuntime.settings.read());
    } catch {
      return err({ type: "MODEL_SETTINGS_UNAVAILABLE" });
    }
  }

  #update(
    change: (settings: ModelSettings) => ModelSettings,
  ): Result<ModelSettings, ModelSettingsError> {
    try {
      return ok(this.deps.modelRuntime.settings.update(change));
    } catch {
      return err({ type: "MODEL_SETTINGS_UNAVAILABLE" });
    }
  }
}

function status(
  id: ModelProviderId,
  type: "api_key" | "oauth",
): ProviderStatus {
  if (type === "api_key") return "apiKey";
  return id === "openai" ? "chatgpt" : "oauth";
}

function thinkingLevels(model: Model<Api>): ThinkingLevel[] {
  return getSupportedThinkingLevels(model);
}
