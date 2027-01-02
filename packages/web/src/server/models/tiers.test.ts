import {
  type AssistantMessage,
  createModels,
  fauxAssistantMessage,
  fauxProvider,
  type FauxResponseFactory,
} from "@earendil-works/pi-ai";
import { describe, expect, it } from "vite-plus/test";

import type { ModelChoice } from "@/definitions/models.defn";
import {
  CONTEXT_BUDGET_TOKENS,
  FALLBACK_COOLDOWN_MS,
  FallbackState,
  type FallbackSwitch,
  type TierSelection,
  TIER_PROVIDER,
  withTiers,
} from "@/server/models/tiers";

const primary = {
  provider: "main",
  modelId: "main-model",
  thinkingLevel: "high",
} as const;
const fallback = {
  provider: "spare",
  modelId: "spare-model",
  thinkingLevel: "off",
} as const;

function setup(
  tiers: TierSelection = { medium: { primary, fallback } },
  windows: { main?: number; spare?: number } = {},
  blocked: ReadonlySet<string> = new Set(),
  hasCredentials: (provider: string) => Promise<boolean> = () =>
    Promise.resolve(true),
) {
  const main = fauxProvider({
    provider: "main",
    models: [
      {
        id: "main-model",
        reasoning: true,
        contextWindow: windows.main ?? 123_000,
      },
      { id: "other" },
    ],
  });
  const spare = fauxProvider({
    provider: "spare",
    models: [
      {
        id: "spare-model",
        reasoning: true,
        contextWindow: windows.spare ?? 128_000,
      },
    ],
  });
  const raw = createModels();
  raw.setProvider(main.provider);
  raw.setProvider(spare.provider);
  const state = new FallbackState();
  const switches: FallbackSwitch[] = [];
  let now = 1_000;
  const models = withTiers(raw, {
    tiers: () => tiers,
    resolve: ({ provider, modelId }) => {
      const model = raw.getModel(provider, modelId);
      return model === undefined
        ? undefined
        : {
            model,
            error: blocked.has(provider) ? `${provider} blocked` : null,
          };
    },
    state,
    hasCredentials,
    now: () => now,
    onSwitch: (event) => {
      switches.push(event);
    },
  });
  const ask = (provider: string, modelId: string) => {
    const model = models.getModel(provider, modelId);
    if (model === undefined) throw new Error("model missing");
    return models.completeSimple(
      model,
      { messages: [{ role: "user", content: "Hi", timestamp: 0 }] },
      { reasoning: "low" },
    );
  };
  return {
    main,
    spare,
    models,
    state,
    switches,
    advance: (ms: number) => {
      now += ms;
    },
    ask: (tier: ModelChoice = "medium") => ask(TIER_PROVIDER, tier),
    askModel: ask,
  };
}

const failure = (message: string): AssistantMessage =>
  fauxAssistantMessage([], { stopReason: "error", errorMessage: message });

function replies(
  text: string,
  seen: (string | undefined)[],
): FauxResponseFactory {
  return (_context, options) => {
    seen.push(options?.reasoning);
    return fauxAssistantMessage(text);
  };
}

describe("withTiers", () => {
  it("describes a tier with the metadata of its primary model", () => {
    const { models } = setup();

    expect(models.getModel(TIER_PROVIDER, "medium")).toMatchObject({
      provider: TIER_PROVIDER,
      id: "medium",
      contextWindow: 123_000,
      reasoning: true,
    });
    expect(models.getModel(TIER_PROVIDER, "huge")).toBeUndefined();
    expect(setup({}).models.getModel(TIER_PROVIDER, "medium")).toBeUndefined();
  });

  it("caps the context window of a tier at the budget and at its fallback", () => {
    const large = { main: 1_000_000, spare: 1_000_000 };
    const window = (
      tiers: TierSelection,
      windows: { main?: number; spare?: number },
    ) => setup(tiers, windows).models.getModel(TIER_PROVIDER, "medium");

    expect(window({ medium: { primary, fallback } }, large)).toMatchObject({
      contextWindow: CONTEXT_BUDGET_TOKENS,
    });
    expect(window({ medium: { primary } }, { main: 100_000 })).toMatchObject({
      contextWindow: 100_000,
    });
    expect(
      window({ medium: { primary, fallback } }, { ...large, spare: 90_000 }),
    ).toMatchObject({ contextWindow: 90_000 });
    expect(window({ medium: { primary } }, { main: 0 })).toMatchObject({
      contextWindow: CONTEXT_BUDGET_TOKENS,
    });
    expect(
      setup({ medium: { primary } }, large).models.getModel(
        "main",
        "main-model",
      ),
    ).toMatchObject({ contextWindow: 1_000_000 });
  });

  it("answers with the primary model and the thinking level of the tier", async () => {
    const { main, spare, ask, switches } = setup();
    const reasoning: (string | undefined)[] = [];
    main.setResponses([replies("from main", reasoning)]);

    const answer = await ask();

    expect(answer).toMatchObject({
      provider: "main",
      model: "main-model",
      content: [{ type: "text", text: "from main" }],
    });
    expect(reasoning).toEqual(["high"]);
    expect(spare.state.callCount).toBe(0);
    expect(switches).toEqual([]);
  });

  it("uses the medium tier for a tier that is not set", async () => {
    const { main, spare, ask } = setup({
      medium: { primary },
      large: { primary: { ...fallback, thinkingLevel: "high" } },
    });
    const reasoning: (string | undefined)[] = [];
    main.setResponses([replies("small", reasoning)]);
    spare.setResponses([replies("large", reasoning)]);

    expect((await ask("small")).provider).toBe("main");
    expect((await ask("large")).provider).toBe("spare");
    expect(reasoning).toEqual(["high", "high"]);
  });

  it("answers with the fallback when the primary fails, and stays on it for the cooldown", async () => {
    const { main, spare, ask, switches, advance } = setup();
    const reasoning: (string | undefined)[] = [];
    main.setResponses([
      failure("429 rate limited"),
      fauxAssistantMessage("main again"),
    ]);
    spare.setResponses([
      replies("from spare", reasoning),
      replies("spare again", reasoning),
    ]);

    const first = await ask();
    advance(FALLBACK_COOLDOWN_MS - 1);
    const second = await ask();
    advance(1);
    const third = await ask();

    expect(first).toMatchObject({
      provider: "spare",
      model: "spare-model",
      content: [{ type: "text", text: "from spare" }],
    });
    expect(second.content).toEqual([{ type: "text", text: "spare again" }]);
    expect(third.content).toEqual([{ type: "text", text: "main again" }]);
    expect(main.state.callCount).toBe(2);
    expect(reasoning).toEqual([undefined, undefined]);
    expect(switches).toEqual([
      {
        tier: "medium",
        primary,
        fallback,
        error: "429 rate limited",
        until: 1_000 + FALLBACK_COOLDOWN_MS,
      },
    ]);
  });

  it("keeps the fallback state of each tier apart, also for the same model", async () => {
    const { main, spare, ask, state } = setup({
      medium: { primary, fallback },
      large: { primary: { ...primary, thinkingLevel: "xhigh" } },
    });
    main.setResponses([
      failure("overloaded"),
      failure("overloaded"),
      fauxAssistantMessage("large on main"),
    ]);
    spare.setResponses([fauxAssistantMessage("medium on spare")]);

    expect((await ask("medium")).provider).toBe("spare");
    expect(await ask("large")).toMatchObject({
      provider: "main",
      stopReason: "error",
    });
    expect((await ask("large")).provider).toBe("main");
    expect(state.all(1_000).map((event) => event.tier)).toEqual(["medium"]);
  });

  it("gives a tier that is not set the medium fallback under its own state", async () => {
    const { main, spare, ask, state, switches } = setup();
    main.setResponses([failure("overloaded"), fauxAssistantMessage("medium")]);
    spare.setResponses([fauxAssistantMessage("small on spare")]);

    expect((await ask("small")).provider).toBe("spare");
    expect(switches.map((event) => event.tier)).toEqual(["small"]);
    expect(state.all(1_000).map((event) => event.tier)).toEqual(["small"]);
    expect((await ask("medium")).provider).toBe("main");
  });

  it("switches the assistant without switching Medium or Small", async () => {
    const { main, spare, ask, state } = setup();
    main.setResponses([
      failure("down"),
      fauxAssistantMessage("medium"),
      fauxAssistantMessage("small"),
    ]);
    spare.setResponses([fauxAssistantMessage("backup")]);
    expect((await ask("assistant")).provider).toBe("spare");
    expect((await ask("medium")).provider).toBe("main");
    expect((await ask("small")).provider).toBe("main");
    expect(state.all(1_000).map((event) => event.tier)).toEqual(["assistant"]);
  });

  it("does not switch after partial output or cancellation", async () => {
    const { main, spare, ask, switches } = setup();
    main.setResponses([
      fauxAssistantMessage("partial", {
        stopReason: "error",
        errorMessage: "lost connection",
      }),
      fauxAssistantMessage([], { stopReason: "aborted" }),
    ]);
    expect((await ask("assistant")).stopReason).toBe("error");
    expect((await ask("assistant")).stopReason).toBe("aborted");
    expect(spare.state.callCount).toBe(0);
    expect(switches).toEqual([]);
  });

  it("keeps the primary error if the backup provider is not configured", async () => {
    const { main, spare, ask, switches } = setup(undefined, {}, undefined, () =>
      Promise.resolve(false),
    );
    main.setResponses([failure("down")]);
    expect(await ask("assistant")).toMatchObject({
      provider: "main",
      errorMessage: "down",
    });
    expect(spare.state.callCount).toBe(0);
    expect(switches).toEqual([]);
  });

  it("does not switch when cancelled during the backup credential check", async () => {
    const controller = new AbortController();
    const { main, spare, models, switches } = setup(
      undefined,
      {},
      undefined,
      () => {
        controller.abort();
        return Promise.resolve(true);
      },
    );
    main.setResponses([failure("down")]);
    const model = models.getModel(TIER_PROVIDER, "assistant");
    if (model === undefined) throw new Error("model missing");
    await models.completeSimple(
      model,
      { messages: [] },
      { signal: controller.signal },
    );
    expect(controller.signal.aborted).toBe(true);
    expect(spare.state.callCount).toBe(0);
    expect(switches).toEqual([]);
  });

  it("keeps the primary error on a context overflow", async () => {
    const { main, spare, ask, switches } = setup();
    main.setResponses([
      failure("prompt is too long: 300000 tokens > 200000 maximum"),
    ]);

    const answer = await ask();

    expect(answer).toMatchObject({ stopReason: "error", provider: "main" });
    expect(spare.state.callCount).toBe(0);
    expect(switches).toEqual([]);
  });

  it("does not switch to a blocked fallback or stay on it", async () => {
    const blocked = new Set<string>();
    const { main, spare, switches, ask } = setup(undefined, {}, blocked);
    main.setResponses([
      failure("one outage"),
      fauxAssistantMessage("back"),
      failure("second outage"),
      fauxAssistantMessage("back again"),
    ]);
    spare.setResponses([fauxAssistantMessage("from the spare")]);

    blocked.add("spare");
    expect((await ask()).errorMessage).toBe("one outage");
    expect(switches).toEqual([]);
    expect((await ask()).stopReason).toBe("stop");

    blocked.delete("spare");
    await ask();
    expect(switches).toHaveLength(1);
    blocked.add("spare");
    expect((await ask()).content).toMatchObject([{ text: "back again" }]);
  });

  it("returns the fallback error when both fail", async () => {
    const { main, spare, ask } = setup();
    main.setResponses([failure("primary down")]);
    spare.setResponses([failure("spare down")]);

    const answer = await ask();

    expect(answer).toMatchObject({
      stopReason: "error",
      provider: "spare",
      errorMessage: "spare down",
    });
  });

  it("passes requests for a real model through, and has no fallback for a tier without one", async () => {
    const direct = setup();
    direct.main.setResponses([failure("down")]);
    expect(await direct.askModel("main", "main-model")).toMatchObject({
      stopReason: "error",
    });
    expect(direct.spare.state.callCount).toBe(0);

    const single = setup({ medium: { primary } });
    single.main.setResponses([failure("down")]);
    expect(await single.ask()).toMatchObject({
      stopReason: "error",
      provider: "main",
    });
  });
});
