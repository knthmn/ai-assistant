import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import {
  createModels,
  fauxAssistantMessage,
  fauxProvider,
  type FauxResponseFactory,
} from "@earendil-works/pi-ai";
import {
  defineExtension,
  Harness,
  MemoryStorage,
} from "@earendil-works/pi-durable";
import { pino } from "pino";
import { describe, expect, it, vi } from "vite-plus/test";

import { createAgentHarness } from "@/server/agent/agentHarness";
import { type AgentState, IDLE_AGENT_STATE } from "@/server/agent/agentState";
import {
  FallbackState,
  type TierSelection,
  tierModel,
  withTiers,
} from "@/server/models/tiers";

function setup(
  openStorage: () => Promise<MemoryStorage>,
  faux = fauxProvider(),
) {
  const models = createModels();
  models.setProvider(faux.provider);
  const model = faux.getModel();
  return createAgentHarness({
    openStorage,
    models,
    activeModel: () => ({ provider: model.provider, modelId: model.id }),
    logger: pino({ level: "silent" }),
    redactor: { redact: (text: string) => text },
  });
}

describe("createAgentHarness", () => {
  const extension = defineExtension({ name: "test" });

  it("opens again after a failed open", async () => {
    let opens = 0;
    const harness = setup(() => {
      opens++;
      return opens === 1
        ? Promise.reject(new Error("locked"))
        : Promise.resolve(new MemoryStorage());
    });

    await expect(harness.start([extension])).rejects.toThrow("locked");
    await harness.start([extension]);
    await harness.close();

    expect(opens).toBe(2);
  });

  it("opens again after the harness closed itself", async () => {
    let opens = 0;
    const opened: Harness[] = [];
    const open = Harness.open.bind(Harness);
    const spy = vi
      .spyOn(Harness, "open")
      .mockImplementation(async (...args) => {
        const harness = await open(...args);
        opened.push(harness);
        return harness;
      });
    const harness = setup(() => {
      opens++;
      return Promise.resolve(new MemoryStorage());
    });

    try {
      await harness.start([extension]);
      await opened[0]?.close(BACKGROUND_CONTEXT);
      await opened[0]?.closed;
      await harness.start([extension]);
      await harness.close();
    } finally {
      spy.mockRestore();
    }

    expect(opens).toBe(2);
  });

  it("enqueues an input without waiting, and runs it after the current turn", async () => {
    const faux = fauxProvider();
    const harness = setup(() => Promise.resolve(new MemoryStorage()), faux);
    const firstStarted = Promise.withResolvers<undefined>();
    const gate = Promise.withResolvers<undefined>();
    const second = Promise.withResolvers<string>();
    faux.setResponses([
      async () => {
        firstStarted.resolve(undefined);
        await gate.promise;
        return fauxAssistantMessage("first");
      },
      (context) => {
        second.resolve(JSON.stringify(context.messages.at(-1)));
        return fauxAssistantMessage("second");
      },
    ]);
    await harness.start([extension]);

    const reply = harness.submit({
      type: "input",
      content: "hello",
      requestId: "message-1",
    });
    await firstStarted.promise;
    let secondStarted = false;
    void second.promise.then(() => {
      secondStarted = true;
    });
    await harness.enqueue({
      type: "input",
      content: "[timer t1] wake up",
      requestId: "timer:t1:1",
      whenBusy: "followUp",
    });
    expect(secondStarted).toBe(false);

    gate.resolve(undefined);
    await expect(reply).resolves.toEqual({ status: "done" });
    await expect(second.promise).resolves.toContain("[timer t1] wake up");
    await harness.close();
  });

  it("runs on a tier model and follows changes of the tier", async () => {
    const first = fauxProvider({
      provider: "first",
      models: [{ id: "first-model", reasoning: true }],
    });
    const second = fauxProvider({
      provider: "second",
      models: [{ id: "second-model", reasoning: true }],
    });
    const used: string[] = [];
    const answer = (text: string): FauxResponseFactory => {
      return (context, options, _state, model) => {
        const history = context.messages
          .filter((message) => message.role === "assistant")
          .map((message) => message.provider);
        used.push(
          `${model.provider}:${options?.reasoning ?? "off"}:${history.join(",")}`,
        );
        return fauxAssistantMessage(text);
      };
    };
    first.setResponses([answer("one")]);
    second.setResponses([answer("two")]);
    const raw = createModels();
    raw.setProvider(first.provider);
    raw.setProvider(second.provider);
    let tiers: TierSelection = {
      medium: {
        primary: {
          provider: "first",
          modelId: "first-model",
          thinkingLevel: "high",
        },
      },
    };
    const harness = createAgentHarness({
      openStorage: () => Promise.resolve(new MemoryStorage()),
      models: withTiers(raw, {
        tiers: () => tiers,
        state: new FallbackState(),
        onSwitch: () => undefined,
      }),
      activeModel: () => tierModel("medium"),
      logger: pino({ level: "silent" }),
      redactor: { redact: (text: string) => text },
    });
    await harness.start([extension]);
    await harness.submit({ type: "input", content: "one", requestId: "1" });

    tiers = {
      medium: {
        primary: {
          provider: "second",
          modelId: "second-model",
          thinkingLevel: "off",
        },
      },
    };
    await harness.submit({ type: "input", content: "two", requestId: "2" });
    await harness.close();

    expect(used).toEqual(["first:high:", "second:off:first"]);
  });

  it("reports whether it works and the newest chat message it placed", async () => {
    const faux = fauxProvider();
    const harness = setup(() => Promise.resolve(new MemoryStorage()), faux);
    const started = Promise.withResolvers<undefined>();
    const gate = Promise.withResolvers<undefined>();
    faux.setResponses([
      async () => {
        started.resolve(undefined);
        await gate.promise;
        return fauxAssistantMessage("done");
      },
    ]);
    await harness.start([extension]);
    const states: AgentState[] = [];
    const unwatch = harness.watch((state) => states.push(state));
    expect(harness.state()).toEqual(IDLE_AGENT_STATE);

    const reply = harness.submit({
      type: "input",
      content: "hello",
      requestId: "m1",
      entry: { kind: "chat.user", data: { messageId: "m1" } },
    });
    await started.promise;
    await expect
      .poll(() => harness.state())
      .toEqual({
        working: true,
        subagentsWorking: 0,
        lastPlacedChatMessageId: "m1",
        awaitingReply: true,
        replyReminded: false,
      });

    gate.resolve(undefined);
    await reply;
    await expect.poll(() => harness.state().working).toBe(false);
    await harness.close();
    unwatch();

    expect(states.at(-1)).toEqual(IDLE_AGENT_STATE);
    expect(states).toContainEqual({
      working: false,
      subagentsWorking: 0,
      lastPlacedChatMessageId: "m1",
      awaitingReply: true,
      replyReminded: false,
    });
  });

  it("lists a chat message as placed only once the agent takes it in", async () => {
    const faux = fauxProvider();
    const harness = setup(() => Promise.resolve(new MemoryStorage()), faux);
    const started = Promise.withResolvers<undefined>();
    const gate = Promise.withResolvers<undefined>();
    faux.setResponses([
      async () => {
        started.resolve(undefined);
        await gate.promise;
        return fauxAssistantMessage("first");
      },
      fauxAssistantMessage("second"),
    ]);
    await harness.start([extension]);
    expect(harness.placedChatMessageIds()).toEqual([]);

    const first = harness.submit({
      type: "input",
      content: "one",
      requestId: "m1",
      entry: { kind: "chat.user", data: { messageId: "m1" } },
    });
    await started.promise;
    const second = harness.submit({
      type: "input",
      content: "two",
      requestId: "m2",
      whenBusy: "steer",
      entry: { kind: "chat.user", data: { messageId: "m2" } },
    });
    await expect.poll(() => harness.state().working).toBe(true);
    expect(harness.placedChatMessageIds()).toEqual(["m1"]);

    gate.resolve(undefined);
    await Promise.all([first, second]);

    expect(harness.placedChatMessageIds()).toEqual(["m1", "m2"]);
    await harness.close();
    expect(harness.placedChatMessageIds()).toEqual([]);
  });
});
