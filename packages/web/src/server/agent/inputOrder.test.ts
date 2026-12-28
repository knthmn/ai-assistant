import {
  createModels,
  type Context as ModelContext,
  fauxAssistantMessage,
  fauxProvider,
  fauxToolCall,
} from "@earendil-works/pi-ai";
import {
  defineExtension,
  defineTool,
  MemoryStorage,
} from "@earendil-works/pi-durable";
import { pino } from "pino";
import { Type } from "typebox";
import { describe, expect, it } from "vite-plus/test";

import { createAgentHarness } from "@/server/agent/agentHarness";
import {
  BACKGROUND_INPUT_WHEN_BUSY,
  USER_INPUT_WHEN_BUSY,
} from "@/server/agent/inputOrder";

function lastUserText(context: ModelContext): string {
  const last = context.messages.findLast((message) => message.role === "user");
  if (last === undefined) return "";
  if (typeof last.content === "string") return last.content;
  return last.content
    .flatMap((part) => (part.type === "text" ? [part.text] : []))
    .join("");
}

describe("input order", () => {
  it("places a user message in the running turn before queued webhooks, timers and agent reports", async () => {
    const faux = fauxProvider();
    const models = createModels();
    models.setProvider(faux.provider);
    const model = faux.getModel();
    const harness = createAgentHarness({
      openStorage: () => Promise.resolve(new MemoryStorage()),
      models,
      activeModel: () => ({ provider: model.provider, modelId: model.id }),
      logger: pino({ level: "silent" }),
      redactor: { redact: (text: string) => text },
    });
    const started = Promise.withResolvers<undefined>();
    const gate = Promise.withResolvers<undefined>();
    const seen: string[] = [];
    faux.setResponses([
      async (context) => {
        seen.push(lastUserText(context));
        started.resolve(undefined);
        await gate.promise;
        return fauxAssistantMessage(fauxToolCall("wait", {}), {
          stopReason: "toolUse",
        });
      },
      ...Array.from({ length: 4 }, () => (context: ModelContext) => {
        seen.push(lastUserText(context));
        return fauxAssistantMessage("ok");
      }),
    ]);
    await harness.start([
      defineExtension({
        name: "test",
        tools: [
          defineTool({
            name: "wait",
            description: "Wait.",
            parameters: Type.Object({}),
            execute: () => Promise.resolve({ output: [] }),
          }),
        ],
      }),
    ]);

    const first = harness.submit({
      type: "input",
      content: "first",
      requestId: "m1",
    });
    await started.promise;
    for (const input of ["webhook", "timer", "report"]) {
      await harness.enqueue({
        type: "input",
        content: input,
        requestId: input,
        whenBusy: BACKGROUND_INPUT_WHEN_BUSY,
      });
    }
    const user = harness.submit({
      type: "input",
      content: "user",
      requestId: "m2",
      whenBusy: USER_INPUT_WHEN_BUSY,
    });
    gate.resolve(undefined);
    await Promise.all([first, user]);

    await expect.poll(() => seen).toHaveLength(5);
    expect(seen).toEqual(["first", "user", "webhook", "timer", "report"]);
    await harness.close();
  });

  it("places all queued user messages in the same model call", async () => {
    const faux = fauxProvider();
    const models = createModels();
    models.setProvider(faux.provider);
    const model = faux.getModel();
    const harness = createAgentHarness({
      openStorage: () => Promise.resolve(new MemoryStorage()),
      models,
      activeModel: () => ({ provider: model.provider, modelId: model.id }),
      logger: pino({ level: "silent" }),
      redactor: { redact: (text: string) => text },
    });
    const started = Promise.withResolvers<undefined>();
    const gate = Promise.withResolvers<undefined>();
    const seen: string[] = [];
    faux.setResponses([
      async () => {
        started.resolve(undefined);
        await gate.promise;
        return fauxAssistantMessage("first reply");
      },
      (context) => {
        seen.push(JSON.stringify(context.messages.slice(-2)));
        return fauxAssistantMessage("both");
      },
    ]);
    await harness.start([defineExtension({ name: "test" })]);

    const first = harness.submit({
      type: "input",
      content: "first",
      requestId: "m1",
    });
    await started.promise;
    const queued = ["second", "third"].map((content) =>
      harness.submit({
        type: "input",
        content,
        requestId: content,
        whenBusy: USER_INPUT_WHEN_BUSY,
      }),
    );
    await new Promise((resolve) => setTimeout(resolve, 100));
    gate.resolve(undefined);
    await Promise.all([first, ...queued]);

    expect(seen).toHaveLength(1);
    expect(seen[0]).toContain("second");
    expect(seen[0]).toContain("third");
    await harness.close();
  });
});
