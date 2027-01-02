import { rm } from "node:fs/promises";

import {
  type Api,
  getSupportedThinkingLevels,
  type Model,
  type Models,
} from "@earendil-works/pi-ai";
import { err, ok, type Result } from "neverthrow";

import {
  type AgentSelection,
  type ClaudeCodeStatusDto,
  type CustomEndpointId,
  type Endpoint,
  type EndpointDraft,
  type EndpointErrorType,
  type EndpointModelListDto,
  ENDPOINTS_MAX,
  isCustomEndpointId,
  isSameEndpointOrigin,
  type EndpointModelListInput,
  LoginProviderId,
  ModelProviderId,
  type ModelProviderDto,
  ModelChoice,
  type ModelSettingsDto,
  ProviderOptions,
  type ProviderDraft,
  type ProviderRef,
  type ProviderStatus,
  type ProviderTestDto,
  type SelectionStatusDto,
  type ThinkingLevel,
  type TierSlot,
  type TierSlotDto,
  type TierSlotSetInput,
} from "@/definitions/models.defn";
import type { Cradle } from "@/server/cradle";
import { PROVIDERS } from "@/server/models/catalog";
import { claudeCodeStatus } from "@/server/models/claudeCodeStatus";
import { fetchEndpointModelIds } from "@/server/models/endpointModelList";
import {
  endpointModels,
  KEYLESS_API_KEY,
  newEndpointId,
} from "@/server/models/endpoints";
import {
  createAgentModels,
  resolveSelection,
  syncEndpoints,
} from "@/server/models/ModelRuntime";
import {
  DEFAULT_PROVIDER_OPTIONS,
  type ModelSettings,
  settingsSelections,
} from "@/server/models/ModelSettingsStore";

const TEST_PROMPT = "Reply with the word OK.";
const TEST_TIMEOUT_MS = 60_000;
const TEST_MESSAGE_MAX_LENGTH = 500;
const CLAUDE_STATUS_TTL_MS = 60_000;

export type ModelSettingsError = { type: "MODEL_SETTINGS_UNAVAILABLE" };
export type TierSlotSetError =
  | ModelSettingsError
  | { type: "MODEL_NOT_FOUND" }
  | { type: "UNSUPPORTED_THINKING_LEVEL" }
  | { type: "SAME_FALLBACK" }
  | { type: "MEDIUM_REQUIRED" }
  | { type: "PRIMARY_REQUIRED" };
export type ProviderDraftError =
  | ModelSettingsError
  | { type: "API_KEY_NOT_SUPPORTED" }
  | { type: "INVALID_OPTIONS" };
export type EndpointError = { type: EndpointErrorType };

const DRAFT_ENDPOINT_ID: CustomEndpointId = "custom-00000000";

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
    const statuses = await this.#statuses(settings.value.endpoints);
    if (statuses.isErr()) return err(statuses.error);

    const { tiers, providers: options, endpoints } = settings.value;
    return ok({
      tiers: {
        assistant: slotDto(tiers.assistant),
        small: slotDto(tiers.small),
        medium: slotDto(tiers.medium),
        large: slotDto(tiers.large),
      },
      ready: this.#isReady(tiers, statuses.value),
      fallbackActive: this.deps.modelRuntime.fallback
        .all(Date.now())
        .map((active) => ({
          tier: active.tier,
          until: new Date(active.until).toISOString(),
          error: this.deps.redactor.redact(active.error),
        })),
      providers: [
        ...ModelProviderId.options.map((id) =>
          this.#providerDto(id, statuses.value.get(id) ?? "none"),
        ),
        ...endpoints.map((endpoint) =>
          this.#endpointDto(
            endpoint,
            statuses.value.get(endpoint.id) ?? "noKey",
          ),
        ),
      ],
      selections: this.#selectionDtos(settings.value),
      catalogRefresh: this.deps.modelRuntime.catalogRefresh.status(),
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

  public async refreshCatalog(): Promise<
    Result<ModelSettingsDto, ModelSettingsError>
  > {
    const settings = this.#read();
    if (settings.isErr()) return err(settings.error);
    const statuses = await this.#statuses(settings.value.endpoints);
    if (statuses.isErr()) return err(statuses.error);
    const configured = ModelProviderId.options.filter(
      (id) => (statuses.value.get(id) ?? "none") !== "none",
    );
    if (configured.length > 0) {
      void this.deps.modelRuntime.catalogRefresh.start(configured);
    }
    return this.get();
  }

  public async isReady(): Promise<boolean> {
    const settings = this.#read();
    if (settings.isErr()) return false;
    const statuses = await this.#statuses(settings.value.endpoints);
    if (statuses.isErr()) return false;
    return this.#isReady(settings.value.tiers, statuses.value);
  }

  public async setTierSlot(
    input: TierSlotSetInput,
  ): Promise<Result<ModelSettingsDto, TierSlotSetError>> {
    if (input.selection !== null) {
      const checked = this.#check(input.selection);
      if (checked.isErr()) return err(checked.error);
    }
    const settings = this.#read();
    if (settings.isErr()) return err(settings.error);
    const next = nextSlot(settings.value.tiers[input.tier], input);
    if (next.isErr()) return err(next.error);
    const written = this.#update((current) => {
      const { [input.tier]: _previous, ...others } = current.tiers;
      return {
        ...current,
        tiers:
          next.value === undefined
            ? others
            : { ...others, [input.tier]: next.value },
      };
    });
    if (written.isErr()) return err(written.error);
    const { tiers } = written.value;
    for (const tier of ModelChoice.options) {
      const follows = input.tier === "medium" && tiers[tier] === undefined;
      if (tier === input.tier || follows) {
        this.deps.modelRuntime.fallback.clear(tier);
      }
    }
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
      this.deps.modelRuntime.catalogs.remove(provider);
      const { fallback } = this.deps.modelRuntime;
      for (const active of fallback.all(Date.now())) {
        if (active.fallback.provider === provider) fallback.clear(active.tier);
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
      this.deps.modelRuntime.catalogs,
    );
    return ok(await this.#runTest(models, model, draft.key));
  }

  public async saveEndpoint(
    draft: EndpointDraft,
  ): Promise<Result<ModelSettingsDto, EndpointError>> {
    const settings = this.#read();
    if (settings.isErr()) return err(settings.error);
    const { endpoints } = settings.value;
    const others = endpoints.filter((endpoint) => endpoint.id !== draft.id);
    if (draft.id !== undefined && others.length === endpoints.length) {
      return err({ type: "ENDPOINT_NOT_FOUND" });
    }
    if (draft.id === undefined && endpoints.length >= ENDPOINTS_MAX) {
      return err({ type: "TOO_MANY_ENDPOINTS" });
    }
    const name = draft.name.toLowerCase();
    if (others.some((endpoint) => endpoint.name.toLowerCase() === name)) {
      return err({ type: "DUPLICATE_NAME" });
    }
    const id =
      draft.id ??
      newEndpointId(
        new Set([DRAFT_ENDPOINT_ID, ...endpoints.map((item) => item.id)]),
      );
    const endpoint: Endpoint = {
      id,
      name: draft.name,
      baseUrl: draft.baseUrl,
      models: draft.models,
    };

    const { credentials } = this.deps.modelRuntime;
    const saved = endpoints.find((item) => item.id === draft.id);
    const moved =
      saved !== undefined &&
      !isSameEndpointOrigin(saved.baseUrl, draft.baseUrl);
    const key = draft.key;
    const writeKey = async () => {
      if (key === undefined) return;
      await credentials.modify(id, () =>
        Promise.resolve({ type: "api_key", key }),
      );
    };
    try {
      if (draft.clearKey === true || moved) await credentials.delete(id);
      if (!moved) await writeKey();
    } catch {
      return err({ type: "MODEL_SETTINGS_UNAVAILABLE" });
    }

    const written = this.#update((current) => ({
      ...current,
      endpoints:
        draft.id === undefined
          ? [...current.endpoints, endpoint]
          : current.endpoints.map((item) => (item.id === id ? endpoint : item)),
    }));
    if (written.isErr()) {
      if (draft.id === undefined) {
        await credentials.delete(id).catch(() => undefined);
      }
      return err(written.error);
    }
    syncEndpoints(this.deps.modelRuntime.models, written.value.endpoints);

    if (moved) {
      try {
        await writeKey();
      } catch {
        return err({ type: "MODEL_SETTINGS_UNAVAILABLE" });
      }
    }
    this.deps.modelRuntime.fallback.clear();
    return this.get();
  }

  public async removeEndpoint(
    id: CustomEndpointId,
  ): Promise<Result<ModelSettingsDto, EndpointError>> {
    const settings = this.#read();
    if (settings.isErr()) return err(settings.error);
    if (!settings.value.endpoints.some((endpoint) => endpoint.id === id)) {
      return err({ type: "ENDPOINT_NOT_FOUND" });
    }
    try {
      await this.deps.modelRuntime.credentials.delete(id);
    } catch {
      return err({ type: "MODEL_SETTINGS_UNAVAILABLE" });
    }
    const written = this.#update((current) => ({
      ...current,
      endpoints: current.endpoints.filter((endpoint) => endpoint.id !== id),
    }));
    if (written.isErr()) return err(written.error);
    syncEndpoints(this.deps.modelRuntime.models, written.value.endpoints);
    this.deps.modelRuntime.fallback.clear();
    return this.get();
  }

  public async testEndpoint(
    draft: EndpointDraft,
  ): Promise<Result<ProviderTestDto, EndpointError>> {
    const settings = this.#read();
    if (settings.isErr()) return err(settings.error);
    if (
      draft.id !== undefined &&
      !settings.value.endpoints.some((endpoint) => endpoint.id === draft.id)
    ) {
      return err({ type: "ENDPOINT_NOT_FOUND" });
    }
    const endpoint: Endpoint = {
      id: draft.id ?? DRAFT_ENDPOINT_ID,
      name: draft.name,
      baseUrl: draft.baseUrl,
      models: draft.models,
    };
    const snapshot: ModelSettings = {
      ...settings.value,
      endpoints: [endpoint],
    };
    const models = createAgentModels(
      this.deps.modelRuntime.credentials,
      { read: () => snapshot },
      this.deps.modelRuntime.claude,
      this.deps.modelRuntime.catalogs,
    );
    const [model] = endpointModels(endpoint);
    if (model === undefined) {
      return ok({
        ok: false,
        model: null,
        message: "The provider has no model to test with.",
      });
    }
    let apiKey = draft.key;
    if (apiKey === undefined && draft.clearKey !== true) {
      const saved = await this.#savedKey(
        settings.value.endpoints,
        draft.id,
        draft.baseUrl,
      );
      if (saved.isErr()) return err(saved.error);
      apiKey = saved.value;
    }
    return ok(
      await this.#runTest(models, model, apiKey ?? KEYLESS_API_KEY, apiKey),
    );
  }

  public async listEndpointModels(
    input: EndpointModelListInput,
  ): Promise<Result<EndpointModelListDto, EndpointError>> {
    let key = input.key;
    if (key === undefined && input.id !== undefined) {
      const settings = this.#read();
      if (settings.isErr()) return err(settings.error);
      if (!settings.value.endpoints.some((item) => item.id === input.id)) {
        return err({ type: "ENDPOINT_NOT_FOUND" });
      }
      const saved = await this.#savedKey(
        settings.value.endpoints,
        input.id,
        input.baseUrl,
      );
      if (saved.isErr()) return err(saved.error);
      key = saved.value;
    }
    const result = await fetchEndpointModelIds(input.baseUrl, key);
    if (result.ok) return ok(result);
    return ok({ ok: false, message: this.#testMessage(result.message, key) });
  }

  async #savedKey(
    endpoints: readonly Endpoint[],
    id: CustomEndpointId | undefined,
    baseUrl: string,
  ): Promise<Result<string | undefined, ModelSettingsError>> {
    const saved = endpoints.find((endpoint) => endpoint.id === id);
    if (saved === undefined || !isSameEndpointOrigin(saved.baseUrl, baseUrl)) {
      return ok(undefined);
    }
    try {
      const stored = await this.deps.modelRuntime.credentials.read(saved.id);
      return ok(stored?.type === "api_key" ? stored.key : undefined);
    } catch {
      return err({ type: "MODEL_SETTINGS_UNAVAILABLE" });
    }
  }

  async #runTest(
    models: Models,
    model: Model<Api>,
    apiKey: string | undefined,
    secret: string | undefined = apiKey,
  ): Promise<ProviderTestDto> {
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
          ...(apiKey === undefined ? {} : { apiKey }),
          maxRetries: 0,
          signal: AbortSignal.timeout(TEST_TIMEOUT_MS),
        },
      );
    } catch (error) {
      return {
        ok: false,
        model: model.name,
        message: this.#testMessage(error, secret),
      };
    }
    if (message.stopReason === "error" || message.stopReason === "aborted") {
      return {
        ok: false,
        model: model.name,
        message: this.#testMessage(
          message.errorMessage ?? "The request failed.",
          secret,
        ),
      };
    }
    return {
      ok: true,
      model: model.name,
      durationMs: Date.now() - started,
    };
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
    for (const selection of settingsSelections(settings)) {
      if (selection.provider !== provider) continue;
      const resolved = this.#resolve(selection);
      if (resolved?.error === null) return resolved.model;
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

  #check(selection: AgentSelection): Result<void, TierSlotSetError> {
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
      endpoint: null,
      name: provider?.name ?? id,
      acceptsApiKey: PROVIDERS[id].apiKey,
      signIn: PROVIDERS[id].oauth && login.success ? login.data : null,
      status,
      models: this.#modelDtos(id),
      catalog: this.deps.modelRuntime.catalogs.dto(
        id,
        this.deps.modelRuntime.catalogRefresh.isChecking(id),
      ),
    };
  }

  #endpointDto(endpoint: Endpoint, status: ProviderStatus): ModelProviderDto {
    const { id, ...config } = endpoint;
    return {
      id,
      endpoint: config,
      name: endpoint.name,
      acceptsApiKey: true,
      signIn: null,
      status,
      models: this.#modelDtos(id),
      catalog: null,
    };
  }

  #modelDtos(id: ProviderRef) {
    return this.deps.modelRuntime.models
      .getModels(id)
      .map((model) => ({
        id: model.id,
        name: model.name,
        thinkingLevels: thinkingLevels(model),
      }))
      .sort((a, b) => a.name.localeCompare(b.name));
  }

  #selectionDtos(settings: ModelSettings): SelectionStatusDto[] {
    return settingsSelections(settings).map((selection) => {
      const resolved = this.#resolve(selection);
      return {
        selection,
        modelName: resolved?.model.name ?? selection.modelId,
        available: resolved !== undefined,
        issue: resolved?.issue ?? null,
      };
    });
  }

  #resolve(selection: AgentSelection) {
    const { models, catalogs } = this.deps.modelRuntime;
    return resolveSelection(models, catalogs, selection);
  }

  #isReady(
    tiers: ModelSettings["tiers"],
    statuses: ReadonlyMap<ProviderRef, ProviderStatus>,
  ): boolean {
    const slot = tiers.assistant ?? tiers.medium;
    if (slot === undefined) return false;
    if (this.#isUsable(slot.primary, statuses)) return true;
    if (isCustomEndpointId(slot.primary.provider)) return false;
    return this.#isUsable(slot.fallback, statuses);
  }

  #isUsable(
    selection: AgentSelection | undefined,
    statuses: ReadonlyMap<ProviderRef, ProviderStatus>,
  ): boolean {
    if (selection === undefined) return false;
    return (
      (statuses.get(selection.provider) ?? "none") !== "none" &&
      this.#resolve(selection)?.error === null
    );
  }

  async #statuses(
    endpoints: readonly Endpoint[],
  ): Promise<
    Result<ReadonlyMap<ProviderRef, ProviderStatus>, ModelSettingsError>
  > {
    try {
      const stored = await this.deps.modelRuntime.credentials.list();
      const statuses = new Map<ProviderRef, ProviderStatus>();
      for (const endpoint of endpoints) statuses.set(endpoint.id, "noKey");
      for (const { providerId, type } of stored) {
        const id = ModelProviderId.safeParse(providerId);
        if (id.success) {
          statuses.set(id.data, status(id.data, type));
        } else if (
          isCustomEndpointId(providerId) &&
          statuses.has(providerId) &&
          type === "api_key"
        ) {
          statuses.set(providerId, "apiKey");
        }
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

function slotDto(slot: TierSlot | undefined): TierSlotDto | null {
  return slot === undefined
    ? null
    : { primary: slot.primary, fallback: slot.fallback ?? null };
}

function sameModel(a: AgentSelection, b: AgentSelection) {
  return a.provider === b.provider && a.modelId === b.modelId;
}

function nextSlot(
  current: TierSlot | undefined,
  { tier, role, selection }: TierSlotSetInput,
): Result<TierSlot | undefined, TierSlotSetError> {
  if (role === "primary") {
    if (selection === null) {
      return tier === "medium"
        ? err({ type: "MEDIUM_REQUIRED" })
        : ok(undefined);
    }
    const fallback = current?.fallback;
    if (fallback !== undefined && sameModel(fallback, selection)) {
      return err({ type: "SAME_FALLBACK" });
    }
    return ok({
      primary: selection,
      ...(fallback === undefined ? {} : { fallback }),
    });
  }
  if (current === undefined) return err({ type: "PRIMARY_REQUIRED" });
  if (selection === null) return ok({ primary: current.primary });
  if (sameModel(current.primary, selection)) {
    return err({ type: "SAME_FALLBACK" });
  }
  return ok({ primary: current.primary, fallback: selection });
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
