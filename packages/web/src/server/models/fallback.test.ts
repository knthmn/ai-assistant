import {
  type AssistantMessage,
  createModels,
  fauxAssistantMessage,
  fauxProvider,
  type FauxResponseFactory,
} from "@earendil-works/pi-ai";
import { describe, expect, it } from "vite-plus/test";

import {
  FALLBACK_COOLDOWN_MS,
  FallbackState,
  type FallbackSwitch,
  withFallback,
} from "@/server/models/fallback";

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

function setup(options: { fallback?: typeof fallback | undefined } = {}) {
  const main = fauxProvider({
    provider: "main",
    models: [{ id: "main-model", reasoning: true }, { id: "other" }],
  });
  const spare = fauxProvider({
    provider: "spare",
    models: [{ id: "spare-model", reasoning: true }],
  });
  const raw = createModels();
  raw.setProvider(main.provider);
  raw.setProvider(spare.provider);
  const state = new FallbackState();
  const switches: FallbackSwitch[] = [];
  let now = 1_000;
  const models = withFallback(raw, {
    selection: () => ({
      primary,
      fallback: "fallback" in options ? options.fallback : fallback,
    }),
    state,
    now: () => now,
    onSwitch: (event) => {
      switches.push(event);
    },
  });
  return {
    main,
    spare,
    models,
    state,
    switches,
    advance: (ms: number) => {
      now += ms;
    },
    ask: (modelId = "main-model") => {
      const model = models.getModel("main", modelId);
      if (model === undefined) throw new Error("model missing");
      return models.completeSimple(
        model,
        { messages: [{ role: "user", content: "Hi", timestamp: 0 }] },
        { reasoning: "high" },
      );
    },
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

describe("withFallback", () => {
  it("passes a working primary through", async () => {
    const { main, spare, ask, switches } = setup();
    main.setResponses([fauxAssistantMessage("from main")]);

    const answer = await ask();

    expect(answer.content).toEqual([{ type: "text", text: "from main" }]);
    expect(spare.state.callCount).toBe(0);
    expect(switches).toEqual([]);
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
        primary,
        fallback,
        error: "429 rate limited",
        until: 1_000 + FALLBACK_COOLDOWN_MS,
      },
    ]);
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

  it("does not touch other models or a missing fallback", async () => {
    const other = setup();
    other.main.setResponses([failure("down")]);
    expect(await other.ask("other")).toMatchObject({ stopReason: "error" });
    expect(other.spare.state.callCount).toBe(0);

    const single = setup({ fallback: undefined });
    single.main.setResponses([failure("down")]);
    expect(await single.ask()).toMatchObject({
      stopReason: "error",
      provider: "main",
    });
  });
});
