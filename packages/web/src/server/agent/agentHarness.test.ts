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

import { createAgentHarness } from "@/server/agent/agentHarness";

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
    model: { provider: model.provider, modelId: model.id },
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
});
