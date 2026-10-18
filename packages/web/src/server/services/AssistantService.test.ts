import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import {
  createModels,
  fauxAssistantMessage,
  fauxProvider,
  fauxText,
  fauxToolCall,
} from "@earendil-works/pi-ai";
import {
  Harness,
  InboxDoc,
  MemoryStorage,
  ROOT_CONVERSATION_ID,
} from "@earendil-works/pi-durable";
import { afterEach, beforeAll, describe, expect, it, vi } from "vite-plus/test";

import { createAgentHarness } from "@/server/agent/agentHarness";
import { useTestDependencies } from "@/server/testUtils";

const faux = fauxProvider();

describe("AssistantService", () => {
  const harnesses: Harness[] = [];

  beforeAll(() => {
    const open = Harness.open.bind(Harness);
    vi.spyOn(Harness, "open").mockImplementation(async (...args) => {
      const harness = await open(...args);
      harnesses.push(harness);
      return harness;
    });
  });

  const { getContainer, nukeAppState } = useTestDependencies({
    agent: ({ logger }) => {
      const models = createModels();
      models.setProvider(faux.provider);
      const model = faux.getModel();
      return createAgentHarness({
        openStorage: () => Promise.resolve(new MemoryStorage()),
        models,
        model: { provider: model.provider, modelId: model.id },
        logger,
      });
    },
  });

  afterEach(() => {
    nukeAppState();
    faux.setResponses([]);
  });

  function sendUserMessage(text: string) {
    const { message, assistant } = getContainer().cradle;
    return assistant.replyTo(message.append({ author: "user", text }));
  }

  function chat() {
    return getContainer()
      .cradle.message.list({ limit: 100 })
      .messages.map((message) => `${message.author}: ${message.text}`)
      .reverse();
  }

  function addMessage(text: string) {
    return fauxAssistantMessage(fauxToolCall("add_message", { text }), {
      stopReason: "toolUse",
    });
  }

  it("replies through add_message", async () => {
    faux.setResponses([addMessage("Hi there")]);

    await sendUserMessage("Hello");

    expect(chat()).toEqual(["user: Hello", "assistant: Hi there"]);
    expect(faux.getPendingResponseCount()).toBe(0);
  });

  it("gives the model the local time and the text of the message", async () => {
    let userText = "";
    faux.setResponses([
      (context) => {
        const last = context.messages.at(-1);
        userText =
          last?.role === "user" && typeof last.content === "string"
            ? last.content
            : JSON.stringify(last?.content);
        return addMessage("ok");
      },
    ]);

    await sendUserMessage("What time is it?");

    expect(userText).toMatch(
      /^\[\d{4}-\d{2}-\d{2} \d{2}:\d{2} [+-]\d{2}:\d{2}\]\nWhat time is it\?$/,
    );
  });

  it("sends a plain text answer as the reply", async () => {
    faux.setResponses([fauxAssistantMessage(fauxText("Plain answer"))]);

    await sendUserMessage("Hello");

    expect(chat()).toEqual(["user: Hello", "assistant: Plain answer"]);
  });

  it("answers a message only once when it is submitted twice", async () => {
    faux.setResponses([addMessage("Once"), addMessage("Twice")]);
    const { message, assistant } = getContainer().cradle;
    const sent = message.append({ author: "user", text: "Hello" });

    await Promise.all([assistant.replyTo(sent), assistant.replyTo(sent)]);

    expect(chat()).toEqual(["user: Hello", "assistant: Once"]);
    expect(faux.getPendingResponseCount()).toBe(1);
  });

  it.each(["length", "error", "aborted"] as const)(
    "does not send an answer that ended with %s",
    async (stopReason) => {
      faux.setResponses([
        fauxAssistantMessage(fauxText("Partial"), { stopReason }),
      ]);

      await sendUserMessage("Hello");

      expect(chat()).toEqual(["user: Hello"]);
    },
  );

  it("makes no further request after a failed reply when nothing waits", async () => {
    faux.setResponses([
      fauxAssistantMessage(fauxText(""), {
        stopReason: "error",
        errorMessage: "boom",
      }),
    ]);
    const calls = faux.state.callCount;

    await sendUserMessage("Hello");

    expect(faux.state.callCount).toBe(calls + 1);
    expect(chat()).toEqual(["user: Hello"]);
  });

  it("answers a message that waited behind a failed reply", async () => {
    const gate = Promise.withResolvers<undefined>();
    faux.setResponses([
      async () => {
        await gate.promise;
        return fauxAssistantMessage(fauxText(""), {
          stopReason: "error",
          errorMessage: "boom",
        });
      },
      addMessage("Second reply"),
    ]);

    const calls = faux.state.callCount;
    const first = sendUserMessage("First");
    await expect.poll(() => faux.state.callCount).toBe(calls + 1);
    const second = sendUserMessage("Second");
    const harness = harnesses.at(-1);
    if (harness === undefined) throw new Error("harness not opened");
    await expect
      .poll(
        async () =>
          (
            await harness.snapshot(
              InboxDoc,
              ROOT_CONVERSATION_ID,
              BACKGROUND_CONTEXT,
            )
          )?.items.length,
      )
      .toBe(1);
    gate.resolve(undefined);
    await Promise.all([first, second]);

    expect(chat()).toEqual([
      "user: First",
      "user: Second",
      "assistant: Second reply",
    ]);
    const root = await harness.root(BACKGROUND_CONTEXT);
    const view = await root.viewState(BACKGROUND_CONTEXT);
    expect(view.value.entries.map((entry) => entry.kind)).toContain(
      "chat.notice",
    );
    view.dispose();
  });

  it("answers both messages when the second arrives while the agent is busy", async () => {
    faux.setResponses([addMessage("First reply"), addMessage("Second reply")]);

    await Promise.all([sendUserMessage("First"), sendUserMessage("Second")]);

    expect(chat()).toEqual([
      "user: First",
      "user: Second",
      "assistant: First reply",
      "assistant: Second reply",
    ]);
  });
});
