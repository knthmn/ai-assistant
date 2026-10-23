import type {
  Api,
  AssistantMessage,
  AssistantMessageEvent,
  AssistantMessageEventStream,
  Context,
  Model,
  Models,
  ModelsSimpleStreamOptions,
  ModelThinkingLevel,
} from "@earendil-works/pi-ai";
import { createAssistantMessageEventStream } from "@earendil-works/pi-ai/utils/event-stream";
import { isContextOverflow } from "@earendil-works/pi-ai/utils/overflow";

type ModelSlot = {
  provider: string;
  modelId: string;
  thinkingLevel: ModelThinkingLevel;
};

export const FALLBACK_COOLDOWN_MS = 10 * 60 * 1000;

export type FallbackSelection = {
  primary?: ModelSlot | undefined;
  fallback?: ModelSlot | undefined;
};

export type FallbackSwitch = {
  primary: ModelSlot;
  fallback: ModelSlot;
  error: string;
  until: number;
};

export class FallbackState {
  #active: FallbackSwitch | undefined;

  current(now: number): FallbackSwitch | undefined {
    const active = this.#active;
    return active !== undefined && active.until > now ? active : undefined;
  }

  start(event: FallbackSwitch) {
    this.#active = event;
  }

  clear() {
    this.#active = undefined;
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

function isSelection(model: Model<Api>, selection: ModelSlot) {
  return (
    model.provider === selection.provider && model.id === selection.modelId
  );
}

function fallbackOptions(
  options: ModelsSimpleStreamOptions | undefined,
  fallback: ModelSlot,
): ModelsSimpleStreamOptions {
  const { reasoning: _reasoning, ...rest } = options ?? {};
  return fallback.thinkingLevel === "off"
    ? rest
    : { ...rest, reasoning: fallback.thinkingLevel };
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

function relay(
  model: Model<Api>,
  primary: AssistantMessageEventStream,
  switchOver: (
    error: AssistantMessage,
  ) => AssistantMessageEventStream | undefined,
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
          const next = switchOver(event.error);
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

export function withFallback(
  models: Models,
  deps: {
    selection: () => FallbackSelection;
    state: FallbackState;
    now?: () => number;
    onSwitch: (event: FallbackSwitch) => void;
  },
): Models {
  const now = deps.now ?? Date.now;

  function streamSimple(
    model: Model<Api>,
    context: Context,
    options?: ModelsSimpleStreamOptions,
  ): AssistantMessageEventStream {
    const { primary, fallback } = deps.selection();
    if (
      primary === undefined ||
      fallback === undefined ||
      !isSelection(model, primary)
    ) {
      return models.streamSimple(model, context, options);
    }
    const fallbackModel = models.getModel(fallback.provider, fallback.modelId);
    if (fallbackModel === undefined) {
      return models.streamSimple(model, context, options);
    }
    const startFallback = () =>
      models.streamSimple(
        fallbackModel,
        context,
        fallbackOptions(options, fallback),
      );

    const active = deps.state.current(now());
    if (
      active !== undefined &&
      sameSelection(active.primary, primary) &&
      sameSelection(active.fallback, fallback)
    ) {
      return startFallback();
    }

    return relay(
      model,
      models.streamSimple(model, context, options),
      (error) => {
        if (!shouldFallBack(error) || options?.signal?.aborted === true) {
          return undefined;
        }
        const event: FallbackSwitch = {
          primary,
          fallback,
          error: error.errorMessage ?? "Unknown error",
          until: now() + FALLBACK_COOLDOWN_MS,
        };
        deps.state.start(event);
        deps.onSwitch(event);
        return startFallback();
      },
    );
  }

  return new Proxy(models, {
    get(target, property, receiver) {
      if (property === "streamSimple") return streamSimple;
      if (property === "completeSimple") {
        return (
          model: Model<Api>,
          context: Context,
          options?: ModelsSimpleStreamOptions,
        ) => streamSimple(model, context, options).result();
      }
      const value: unknown = Reflect.get(target, property, receiver);
      return typeof value === "function"
        ? (value as (...args: unknown[]) => unknown).bind(target)
        : value;
    },
  });
}
