import { tmpdir } from "node:os";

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
import { NodeExecutionEnv } from "@earendil-works/pi-durable/env/node";
import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vite-plus/test";

import type { AgentReply } from "@/server/agent/agentHarness";
import { createAgentHarness } from "@/server/agent/agentHarness";
import type { ChatSignal } from "@/server/cradle";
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
        env: new NodeExecutionEnv({ cwd: tmpdir() }),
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

  it("runs bash on the agent's machine and sees the output", async () => {
    let transcript = "";
    faux.setResponses([
      fauxAssistantMessage(
        fauxToolCall("bash", { command: "echo $((6 * 7))-from-the-machine" }),
        { stopReason: "toolUse" },
      ),
      (context) => {
        transcript = JSON.stringify(context.messages);
        return addMessage("Done");
      },
    ]);

    await sendUserMessage("Run something");

    expect(transcript).toContain("42-from-the-machine");
    expect(transcript).toContain("You have your own Linux machine");
    expect(transcript).toContain("stops after a minute");
    expect(chat()).toEqual(["user: Run something", "assistant: Done"]);
  });

  it("keeps the sandbox running while it replies", async () => {
    const release = vi.fn();
    const hold = vi
      .spyOn(getContainer().cradle.sandbox, "hold")
      .mockReturnValue(release);
    let duringReply = { holds: 0, releases: 0 };
    faux.setResponses([
      () => {
        duringReply = {
          holds: hold.mock.calls.length,
          releases: release.mock.calls.length,
        };
        return addMessage("ok");
      },
    ]);

    try {
      await sendUserMessage("Hello");
    } finally {
      hold.mockRestore();
    }

    expect(duringReply).toEqual({ holds: 1, releases: 0 });
    expect(release).toHaveBeenCalledTimes(1);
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

describe("AssistantService status", () => {
  const replies: PromiseWithResolvers<AgentReply>[] = [];
  const { getContainer, nukeAppState } = useTestDependencies({
    agent: () => ({
      start: () => Promise.resolve(),
      submit: () => {
        const reply = Promise.withResolvers<AgentReply>();
        replies.push(reply);
        return reply.promise;
      },
      close: () => Promise.resolve(),
    }),
  });
  const events: ChatSignal[] = [];
  let unsubscribe: () => void;

  beforeEach(() => {
    unsubscribe = getContainer().cradle.chatEvents.subscribe(
      "chat",
      (event) => {
        if (event.type !== "messageAdded") events.push(event);
      },
    );
  });

  afterEach(() => {
    unsubscribe();
    events.length = 0;
    replies.length = 0;
    nukeAppState();
  });

  function reply(text: string) {
    const { message, assistant } = getContainer().cradle;
    return assistant.replyTo(message.append({ author: "user", text }));
  }

  it("reports working while replies run", async () => {
    const { assistant } = getContainer().cradle;

    const first = reply("first");
    const second = reply("second");
    await expect.poll(() => replies).toHaveLength(2);
    expect(assistant.isWorking()).toBe(true);
    replies[0]?.resolve({ status: "done" });
    await first;
    expect(assistant.isWorking()).toBe(true);
    replies[1]?.resolve({ status: "done" });
    await second;

    expect(assistant.isWorking()).toBe(false);
    expect(events).toEqual([
      { type: "status", working: true },
      { type: "status", working: false },
    ]);
  });

  it("reports a reply that ended unanswered", async () => {
    const pending = reply("Hello");
    await expect.poll(() => replies).toHaveLength(1);

    replies[0]?.resolve({ status: "unanswered", reason: "error", detail: "x" });
    await pending;

    expect(events).toContainEqual({
      type: "replyFailed",
      messageId: expect.any(String) as string,
    });
  });

  it("reports a reply that could not be submitted", async () => {
    const pending = reply("Hello");
    await expect.poll(() => replies).toHaveLength(1);

    replies[0]?.reject(new Error("agent down"));
    await pending;

    expect(events).toEqual([
      { type: "status", working: true },
      { type: "replyFailed", messageId: expect.any(String) as string },
      { type: "status", working: false },
    ]);
  });
});
