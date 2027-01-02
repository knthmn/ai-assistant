import type {
  Api,
  AssistantMessage,
  AssistantMessageEvent,
  AssistantMessageEventStream,
  Context,
  DeferredHandle,
  Model,
  Models,
  ModelsDeferredCancelOptions,
  ModelsDeferredFetchOptions,
  ModelsSimpleStreamOptions,
  ModelThinkingLevel,
} from "@earendil-works/pi-ai";
import { createAssistantMessageEventStream } from "@earendil-works/pi-ai/utils/event-stream";
import { isContextOverflow } from "@earendil-works/pi-ai/utils/overflow";

import { isCatalogProviderId, ModelChoice } from "@/definitions/models.defn";

export const TIER_PROVIDER = "tier";
export const FALLBACK_COOLDOWN_MS = 10 * 60 * 1000;
export const CONTEXT_BUDGET_TOKENS = 160_000;

type ModelSlot = {
  provider: string;
  modelId: string;
  thinkingLevel: ModelThinkingLevel;
};

export type ResolvedSlot = { model: Model<Api>; error: string | null };

type TierModels = { primary: ModelSlot; fallback?: ModelSlot | undefined };

export type TierSelection = {
  [tier in ModelChoice]?: TierModels | undefined;
};

export type FallbackSwitch = {
  tier: ModelChoice;
  primary: ModelSlot;
  fallback: ModelSlot;
  error: string;
  until: number;
};

export function tierModel(tier: ModelChoice) {
  return { provider: TIER_PROVIDER, modelId: tier };
}

function knownWindow(model: Model<Api> | undefined): number {
  const window = model?.contextWindow ?? 0;
  return window > 0 ? window : Number.POSITIVE_INFINITY;
}

function resolveTier(
  tiers: TierSelection,
  tier: ModelChoice,
): TierModels | undefined {
  return tiers[tier] ?? tiers.medium;
}

export class FallbackState {
  readonly #active = new Map<ModelChoice, FallbackSwitch>();

  current(tier: ModelChoice, now: number): FallbackSwitch | undefined {
    const active = this.#active.get(tier);
    return active !== undefined && active.until > now ? active : undefined;
  }

  all(now: number): FallbackSwitch[] {
    return ModelChoice.options.flatMap((tier) => this.current(tier, now) ?? []);
  }

  start(event: FallbackSwitch) {
    this.#active.set(event.tier, event);
  }

  clear(tier?: ModelChoice) {
    if (tier === undefined) this.#active.clear();
    else this.#active.delete(tier);
  }
}

export function shouldFallBack(message: AssistantMessage): boolean {
  return message.stopReason === "error" && !isContextOverflow(message);
}

function sameSelection(a: ModelSlot, b: ModelSlot) {
  return (
    a.provider === b.provider &&
    a.modelId === b.modelId &&
    a.thinkingLevel === b.thinkingLevel
  );
}

function slotOptions(
  options: ModelsSimpleStreamOptions | undefined,
  slot: ModelSlot,
): ModelsSimpleStreamOptions {
  const { reasoning: _reasoning, ...rest } = options ?? {};
  return slot.thinkingLevel === "off"
    ? rest
    : { ...rest, reasoning: slot.thinkingLevel };
}

function failed(model: Model<Api>, error: unknown): AssistantMessage {
  return {
    role: "assistant",
    content: [],
    api: model.api,
    provider: model.provider,
    model: model.id,
    usage: {
      input: 0,
      output: 0,
      cacheRead: 0,
      cacheWrite: 0,
      totalTokens: 0,
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
    },
    stopReason: "error",
    errorMessage: error instanceof Error ? error.message : String(error),
    timestamp: Date.now(),
  };
}

function failedStream(model: Model<Api>, error: string) {
  const out = createAssistantMessageEventStream();
  out.push({ type: "error", reason: "error", error: failed(model, error) });
  return out;
}

function relay(
  model: Model<Api>,
  primary: AssistantMessageEventStream,
  switchOver: (
    error: AssistantMessage,
  ) => Promise<AssistantMessageEventStream | undefined>,
): AssistantMessageEventStream {
  const out = createAssistantMessageEventStream();
  const forward = async (
    source: AsyncIterable<AssistantMessageEvent>,
    canSwitch: boolean,
  ) => {
    const held: AssistantMessageEvent[] = [];
    let committed = false;
    for await (const event of source) {
      if (!committed) {
        if (event.type === "error" && canSwitch) {
          const next = await switchOver(event.error);
          if (next !== undefined) {
            await forward(next, false);
            return;
          }
        }
        const opening =
          event.type !== "done" &&
          event.type !== "error" &&
          event.partial.content.length === 0;
        if (opening) {
          held.push(event);
          continue;
        }
        committed = true;
        for (const waiting of held.splice(0)) out.push(waiting);
      }
      out.push(event);
    }
  };
  forward(primary, true).then(
    () => {
      out.end();
    },
    (error: unknown) => {
      const message = failed(model, error);
      out.push({ type: "error", reason: "error", error: message });
    },
  );
  return out;
}

function tierOf(model: Model<Api>): ModelChoice | undefined {
  if (model.provider !== TIER_PROVIDER) return undefined;
  const tier = ModelChoice.safeParse(model.id);
  return tier.success ? tier.data : undefined;
}

export function withTiers(
  models: Models,
  deps: {
    tiers: () => TierSelection;
    resolve?: (slot: ModelSlot) => ResolvedSlot | undefined;
    hasCredentials?: (provider: string) => Promise<boolean>;
    state: FallbackState;
    now?: () => number;
    onSwitch: (event: FallbackSwitch) => void;
  },
): Models {
  const now = deps.now ?? Date.now;
  const resolve =
    deps.resolve ??
    ((slot: ModelSlot): ResolvedSlot | undefined => {
      const model = models.getModel(slot.provider, slot.modelId);
      return model === undefined ? undefined : { model, error: null };
    });

  function primaryModel(tier: ModelChoice) {
    const slot = resolveTier(deps.tiers(), tier);
    if (slot === undefined) return undefined;
    const primary = resolve(slot.primary);
    if (primary !== undefined) return { slot, ...primary };
    if (
      !isCatalogProviderId(slot.primary.provider) ||
      slot.fallback === undefined
    ) {
      return undefined;
    }
    const backup = resolve(slot.fallback);
    if (backup?.error !== null) return undefined;
    return {
      slot,
      model: backup.model,
      error: "The primary model is unavailable.",
    };
  }

  function getModel(provider: string, id: string): Model<Api> | undefined {
    if (provider !== TIER_PROVIDER) return models.getModel(provider, id);
    const tier = ModelChoice.safeParse(id);
    if (!tier.success) return undefined;
    const resolved = primaryModel(tier.data);
    if (resolved === undefined) return undefined;
    const fallback = resolved.slot.fallback;
    const fallbackModel =
      fallback === undefined ? undefined : resolve(fallback)?.model;
    return {
      ...resolved.model,
      provider: TIER_PROVIDER,
      id: tier.data,
      contextWindow: Math.min(
        knownWindow(resolved.model),
        knownWindow(fallbackModel),
        CONTEXT_BUDGET_TOKENS,
      ),
    };
  }

  function realModel(model: Model<Api>): Model<Api> {
    const tier = tierOf(model);
    if (tier === undefined) return model;
    return primaryModel(tier)?.model ?? model;
  }

  function streamSimple(
    model: Model<Api>,
    context: Context,
    options?: ModelsSimpleStreamOptions,
  ): AssistantMessageEventStream {
    const tier = tierOf(model);
    if (tier === undefined) return models.streamSimple(model, context, options);
    const resolved = primaryModel(tier);
    if (resolved === undefined) {
      return failedStream(model, `The ${tier} model tier has no model.`);
    }
    const { slot, model: primary } = resolved;
    const start = (target: ResolvedSlot, selection: ModelSlot) =>
      target.error === null
        ? models.streamSimple(
            target.model,
            context,
            slotOptions(options, selection),
          )
        : failedStream(target.model, target.error);
    const startPrimary = () => start(resolved, slot.primary);
    const fallback = slot.fallback;
    const resolvedFallback =
      fallback === undefined ? undefined : resolve(fallback);
    if (
      fallback === undefined ||
      resolvedFallback === undefined ||
      resolvedFallback.error !== null
    ) {
      return startPrimary();
    }
    const startFallback = () => start(resolvedFallback, fallback);

    const active = deps.state.current(tier, now());
    if (
      active !== undefined &&
      sameSelection(active.primary, slot.primary) &&
      sameSelection(active.fallback, fallback)
    ) {
      return startFallback();
    }

    return relay(primary, startPrimary(), async (error) => {
      if (
        !shouldFallBack(error) ||
        error.content.length > 0 ||
        (await deps.hasCredentials?.(fallback.provider)) === false ||
        options?.signal?.aborted === true
      ) {
        return undefined;
      }
      const event: FallbackSwitch = {
        tier,
        primary: slot.primary,
        fallback,
        error: error.errorMessage ?? "Unknown error",
        until: now() + FALLBACK_COOLDOWN_MS,
      };
      deps.state.start(event);
      deps.onSwitch(event);
      return startFallback();
    });
  }

  return new Proxy(models, {
    get(target, property, receiver) {
      switch (property) {
        case "getModel":
          return getModel;
        case "streamSimple":
          return streamSimple;
        case "completeSimple":
          return (
            model: Model<Api>,
            context: Context,
            options?: ModelsSimpleStreamOptions,
          ) => streamSimple(model, context, options).result();
        case "streamDeferred":
          return (
            model: Model<Api>,
            handle: DeferredHandle,
            options?: ModelsDeferredFetchOptions,
          ) => target.streamDeferred(realModel(model), handle, options);
        case "fetchDeferred":
          return (
            model: Model<Api>,
            handle: DeferredHandle,
            options?: ModelsDeferredFetchOptions,
          ) => target.fetchDeferred(realModel(model), handle, options);
        case "cancelDeferred":
          return (
            model: Model<Api>,
            handle: DeferredHandle,
            options?: ModelsDeferredCancelOptions,
          ) => target.cancelDeferred(realModel(model), handle, options);
      }
      const value: unknown = Reflect.get(target, property, receiver);
      return typeof value === "function"
        ? (value as (...args: unknown[]) => unknown).bind(target)
        : value;
    },
  });
}
