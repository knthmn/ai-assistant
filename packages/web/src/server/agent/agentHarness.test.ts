import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import {
  createModels,
  fauxAssistantMessage,
  fauxProvider,
} from "@earendil-works/pi-ai";
import {
  defineExtension,
  Harness,
  MemoryStorage,
} from "@earendil-works/pi-durable";
import { pino } from "pino";
import { describe, expect, it, vi } from "vite-plus/test";

import {
  type AgentModel,
  createAgentHarness,
} from "@/server/agent/agentHarness";

function setup(
  openStorage: () => Promise<MemoryStorage>,
  faux = fauxProvider(),
  activeModel?: () => AgentModel | undefined,
) {
  const models = createModels();
  models.setProvider(faux.provider);
  const model = faux.getModel();
  return createAgentHarness({
    openStorage,
    models,
    activeModel:
      activeModel ?? (() => ({ provider: model.provider, modelId: model.id })),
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

  it("uses the active model when it opens and after a change", async () => {
    const faux = fauxProvider({
      models: [{ id: "first", reasoning: true }, { id: "second" }],
    });
    const used: string[] = [];
    faux.setResponses(
      Array.from({ length: 2 }, () => (_context, options, _state, model) => {
        used.push(`${model.id}:${options?.reasoning ?? "off"}`);
        return fauxAssistantMessage("ok");
      }),
    );
    const storage = new MemoryStorage();
    let active: AgentModel | undefined = {
      provider: faux.getModel().provider,
      modelId: "first",
      thinkingLevel: "high",
    };
    const harness = setup(
      () => Promise.resolve(storage),
      faux,
      () => active,
    );
    await harness.start([extension]);
    await harness.submit({ type: "input", content: "one", requestId: "1" });

    active = { provider: active.provider, modelId: "second" };
    await harness.configureModel(active);
    await harness.submit({ type: "input", content: "two", requestId: "2" });
    await harness.close();

    expect(used).toEqual(["first:high", "second:high"]);
  });
});
