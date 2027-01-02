import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import {
  createModels,
  fauxAssistantMessage,
  fauxProvider,
  fauxToolCall,
  type FauxResponseFactory,
} from "@earendil-works/pi-ai";
import {
  type ConversationId,
  defineExtension,
  defineTool,
  Harness,
  section,
  MemoryStorage,
  type Storage,
} from "@earendil-works/pi-durable";
import { openNodeSqliteStorage } from "@earendil-works/pi-durable/storage/sqlite/node";
import { type Logger, pino } from "pino";
import { Type } from "typebox";
import { describe, expect, it, vi } from "vite-plus/test";

import { createAgentHarness } from "@/server/agent/agentHarness";
import { AgentsDoc } from "@/server/agent/agentRegistry";
import { type AgentState, IDLE_AGENT_STATE } from "@/server/agent/agentState";
import { createCompactionLogExtension } from "@/server/agent/compactionLogExtension";
import {
  FallbackState,
  type TierSelection,
  tierModel,
  withTiers,
} from "@/server/models/tiers";

function setup(openStorage: () => Promise<Storage>, faux = fauxProvider()) {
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

  it("does not open the harness again to abort a conversation after close", async () => {
    let opens = 0;
    const harness = setup(() => {
      opens++;
      return Promise.resolve(new MemoryStorage());
    });
    await harness.start([extension]);
    await harness.close();

    await harness.abortConversation(1 as ConversationId);

    expect(opens).toBe(1);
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

  it("withdraws matching queued inputs and keeps the others", async () => {
    const faux = fauxProvider();
    const harness = setup(() => Promise.resolve(new MemoryStorage()), faux);
    const started = Promise.withResolvers<undefined>();
    const gate = Promise.withResolvers<undefined>();
    const later = Promise.withResolvers<string>();
    faux.setResponses([
      async () => {
        started.resolve(undefined);
        await gate.promise;
        return fauxAssistantMessage("first");
      },
      (context) => {
        later.resolve(JSON.stringify(context.messages));
        return fauxAssistantMessage("second");
      },
    ]);
    await harness.start([extension]);
    const reply = harness.submit({
      type: "input",
      content: "hello",
      requestId: "one",
    });
    await started.promise;
    for (const name of ["drop", "keep"])
      await harness.enqueue({
        type: "input",
        content: `${name} me`,
        requestId: name,
        whenBusy: "followUp",
        entry: { kind: "test.wake", data: { name } },
      });

    await harness.withdraw(
      ({ data }) => JSON.stringify(data) === '{"name":"drop"}',
    );
    gate.resolve(undefined);
    await reply;

    const messages = await later.promise;
    expect(messages).toContain("keep me");
    expect(messages).not.toContain("drop me");
    await harness.close();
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
        chatWork: [{ type: "message", messageId: "m1" }],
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
      chatWork: [],
      lastPlacedChatMessageId: "m1",
      awaitingReply: true,
      replyReminded: false,
    });
  });

  it("knows the chat work of the turn and the queue, also after the storage opens again", async () => {
    const dir = await mkdtemp(join(tmpdir(), "ai-assistant-harness-"));
    const openStorage = () => openNodeSqliteStorage(join(dir, "agent.sqlite"));
    const replies = defineExtension({
      name: "replies",
      tools: [
        defineTool({
          name: "add_message",
          description: "Reply.",
          parameters: Type.Object({
            messageId: Type.String(),
            status: Type.String(),
            closes: Type.Array(Type.String()),
          }),
          execute: (args) => Promise.resolve({ output: [], details: args }),
        }),
      ],
    });
    const gate = Promise.withResolvers<undefined>();
    const wait: FauxResponseFactory = async (_transcript, options) => {
      const aborted = Promise.withResolvers<undefined>();
      options?.signal?.addEventListener("abort", () => {
        aborted.resolve(undefined);
      });
      await Promise.race([gate.promise, aborted.promise]);
      return fauxAssistantMessage("done");
    };
    const message = (id: string) => ({
      type: "input" as const,
      content: id,
      requestId: id,
      whenBusy: "followUp" as const,
      entry: { kind: "chat.user", data: { messageId: id } },
    });
    const expected = [
      { type: "message", messageId: "m2" },
      { type: "reply", messageId: "r1", status: "working", closes: [] },
      { type: "message", messageId: "m3" },
    ];
    try {
      const faux = fauxProvider();
      faux.setResponses([
        fauxAssistantMessage("first turn"),
        fauxAssistantMessage(
          fauxToolCall("add_message", {
            messageId: "r1",
            status: "working",
            closes: [],
          }),
          { stopReason: "toolUse" },
        ),
        wait,
      ]);
      const first = setup(openStorage, faux);
      await first.start([replies]);
      await first.submit(message("m1"));
      await first.enqueue(message("m2"));
      await expect.poll(() => first.state().chatWork).toHaveLength(2);
      await first.enqueue(message("m3"));
      await expect.poll(() => first.state().chatWork).toEqual(expected);
      await first.close();

      const again = fauxProvider();
      again.setResponses([wait, fauxAssistantMessage("done")]);
      const second = setup(openStorage, again);
      await second.start([replies]);
      await expect.poll(() => second.state().chatWork).toEqual(expected);
      gate.resolve(undefined);
      await expect.poll(() => second.state().chatWork).toEqual([]);
      await second.close();
    } finally {
      gate.resolve(undefined);
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("knows the chat state of a long history when an interrupted tool runs again", async () => {
    const opened: Harness[] = [];
    const open = Harness.open.bind(Harness);
    const spy = vi
      .spyOn(Harness, "open")
      .mockImplementation(async (...args) => {
        const harness = await open(...args);
        opened.push(harness);
        return harness;
      });
    const dir = await mkdtemp(join(tmpdir(), "ai-assistant-harness-"));
    const openStorage = () => openNodeSqliteStorage(join(dir, "agent.sqlite"));
    const message = (id: string) => ({
      type: "input" as const,
      content: id,
      requestId: id,
      entry: { kind: "chat.user", data: { messageId: id } },
    });
    const replies = (execute: (signal?: AbortSignal) => Promise<void>) =>
      defineExtension({
        name: "replies",
        tools: [
          defineTool({
            name: "add_message",
            description: "Reply.",
            parameters: Type.Object({}),
            replay: "safe",
            execute: async (_args, _api, { abortSignal }) => {
              await execute(abortSignal);
              return { output: [] };
            },
          }),
        ],
      });
    try {
      const faux = fauxProvider();
      faux.setResponses([
        fauxAssistantMessage("first turn"),
        fauxAssistantMessage(fauxToolCall("add_message", {}), {
          stopReason: "toolUse",
        }),
      ]);
      const first = setup(openStorage, faux);
      const started = Promise.withResolvers<undefined>();
      await first.start([
        replies((signal) => {
          started.resolve(undefined);
          return new Promise((_resolve, reject) => {
            signal?.addEventListener("abort", () => {
              reject(new Error("aborted"));
            });
          });
        }),
      ]);
      await first.submit(message("m1"));
      const inner = opened[0];
      if (inner === undefined) throw new Error("harness not opened");
      const root = await inner.root(BACKGROUND_CONTEXT);
      for (let index = 0; index < 600; index++) {
        await inner.commit(
          (tx) => tx.appendEntry(root.id, { kind: "test.note" }),
          BACKGROUND_CONTEXT,
        );
      }
      await first.enqueue(message("m2"));
      await started.promise;
      await first.close();

      const again = fauxProvider();
      again.setResponses([fauxAssistantMessage("done")]);
      const second = setup(openStorage, again);
      const seen = Promise.withResolvers<unknown>();
      await second.start([
        replies(() => {
          seen.resolve({
            work: second.state().chatWork,
            placed: second.placedChatMessageIds(),
          });
          return Promise.resolve();
        }),
      ]);
      await expect(seen.promise).resolves.toEqual({
        work: [{ type: "message", messageId: "m2" }],
        placed: ["m1", "m2"],
      });
      await expect.poll(() => second.state().working).toBe(false);
      await second.close();
    } finally {
      spy.mockRestore();
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("reports a working agent, also after the storage opens again", async () => {
    const dir = await mkdtemp(join(tmpdir(), "ai-assistant-harness-"));
    const openStorage = () => openNodeSqliteStorage(join(dir, "agent.sqlite"));
    const register = defineExtension({
      name: "register",
      tools: [
        defineTool({
          name: "register",
          description: "Register this conversation as an agent.",
          parameters: Type.Object({}),
          execute: async (_args, api, context) => {
            await api.commit(async (tx) => {
              const state = await tx.doc(AgentsDoc, api.conversationId);
              state.agents.push({
                name: "flights",
                conversationId: api.conversationId,
                title: "Comparing flights",
                threadId: null,
                workStartedAt: 5,
                reportedAnswers: [],
              });
            }, context);
            return { output: [] };
          },
        }),
      ],
    });
    const gate = Promise.withResolvers<undefined>();
    const wait: FauxResponseFactory = async (_transcript, options) => {
      const aborted = Promise.withResolvers<undefined>();
      options?.signal?.addEventListener("abort", () => {
        aborted.resolve(undefined);
      });
      await Promise.race([gate.promise, aborted.promise]);
      return fauxAssistantMessage("done");
    };
    const expected = [
      {
        name: "flights",
        title: "Comparing flights",
        chat: null,
        startedAt: new Date(5),
      },
    ];
    try {
      const faux = fauxProvider();
      faux.setResponses([
        fauxAssistantMessage(fauxToolCall("register", {}), {
          stopReason: "toolUse",
        }),
        wait,
      ]);
      const first = setup(openStorage, faux);
      const work = vi.fn();
      first.watchWork(work);
      await first.start([register]);
      await first.enqueue({ type: "input", content: "go", requestId: "m1" });
      await expect.poll(() => first.liveStatuses()).toMatchObject(expected);
      expect(work).toHaveBeenCalled();
      await first.close();

      const again = fauxProvider();
      again.setResponses([wait]);
      const second = setup(openStorage, again);
      await second.start([register]);
      await expect(second.liveStatuses()).resolves.toMatchObject(expected);
      work.mockClear();
      second.watchWork(work);
      gate.resolve(undefined);
      await expect.poll(() => second.liveStatuses()).toEqual([]);
      expect(work).toHaveBeenCalled();
      await second.close();
    } finally {
      gate.resolve(undefined);
      await rm(dir, { recursive: true, force: true });
    }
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

  it("logs a harness report with its kind and a redacted error", async () => {
    const faux = fauxProvider();
    faux.setResponses([fauxAssistantMessage("ok")]);
    const models = createModels();
    models.setProvider(faux.provider);
    const model = faux.getModel();
    const error = vi.fn();
    const harness = createAgentHarness({
      openStorage: () => Promise.resolve(new MemoryStorage()),
      models,
      activeModel: () => ({ provider: model.provider, modelId: model.id }),
      logger: { error } as unknown as Logger,
      redactor: { redact: (text) => text.replaceAll("hunter2", "[secret]") },
    });
    await harness.start([
      defineExtension({
        name: "broken",
        sections: [
          section("broken", () => {
            throw new Error("section failed with hunter2");
          }),
        ],
      }),
    ]);

    await harness.submit({ type: "input", content: "hi", requestId: "1" });
    await harness.close();

    expect(error).toHaveBeenCalledWith(
      {
        kind: "extension_error",
        err: expect.objectContaining({
          message: "section failed with [secret]",
        }) as unknown,
      },
      "Agent harness reported an error",
    );
  });

  it("keeps the chat progress when more entries than the view window follow the newest chat message", async () => {
    const opened: Harness[] = [];
    const open = Harness.open.bind(Harness);
    const spy = vi
      .spyOn(Harness, "open")
      .mockImplementation(async (...args) => {
        const harness = await open(...args);
        opened.push(harness);
        return harness;
      });
    const faux = fauxProvider();
    faux.setResponses([fauxAssistantMessage("ok")]);
    const dir = await mkdtemp(join(tmpdir(), "ai-assistant-harness-"));
    const storage = () => openNodeSqliteStorage(join(dir, "agent.sqlite"));
    const progress = {
      lastPlacedChatMessageId: "m1",
      awaitingReply: false,
      replyReminded: false,
    };

    try {
      const harness = setup(storage, faux);
      await harness.start([extension]);
      await harness.submit({
        type: "input",
        content: "hello",
        requestId: "m1",
        entry: { kind: "chat.user", data: { messageId: "m1" } },
      });
      const inner = opened[0];
      if (inner === undefined) throw new Error("harness not opened");
      const root = await inner.root(BACKGROUND_CONTEXT);
      await inner.commit(
        (tx) =>
          tx.appendEntry(root.id, {
            kind: "test.reply",
            model: [
              {
                role: "toolResult",
                toolCallId: "call",
                toolName: "add_message",
                content: [],
                isError: false,
                timestamp: 0,
              },
            ],
          }),
        BACKGROUND_CONTEXT,
      );
      for (let index = 0; index < 120; index++) {
        await inner.commit(
          (tx) => tx.appendEntry(root.id, { kind: "test.note" }),
          BACKGROUND_CONTEXT,
        );
      }
      await expect.poll(() => harness.state()).toMatchObject(progress);
      expect(harness.placedChatMessageIds()).toEqual(["m1"]);

      await inner.commit(async (tx) => {
        await tx.appendEntry(root.id, {
          kind: "chat.user",
          data: { messageId: "m2" },
        });
        for (let index = 0; index < 150; index++) {
          await tx.appendEntry(root.id, { kind: "test.note" });
        }
      }, BACKGROUND_CONTEXT);
      const later = {
        lastPlacedChatMessageId: "m2",
        awaitingReply: true,
        replyReminded: false,
      };

      await expect.poll(() => harness.state()).toMatchObject(later);
      expect(harness.placedChatMessageIds()).toEqual(["m1", "m2"]);
      await harness.close();

      const reopened = setup(storage, faux);
      await reopened.start([extension]);
      expect(reopened.state()).toMatchObject(later);
      expect(reopened.placedChatMessageIds()).toEqual(["m1", "m2"]);
      await reopened.close();
    } finally {
      spy.mockRestore();
      await rm(dir, { recursive: true, force: true });
    }
  });

  describe("context budget", () => {
    const SUMMARIZER = "context summarization assistant";
    const tokens = (count: number) => "x".repeat(count * 3.5);

    function budgetSetup() {
      const faux = fauxProvider({
        provider: "large",
        models: [{ id: "large-model", contextWindow: 1_000_000 }],
      });
      const summarizerGate = { wait: Promise.resolve() };
      let summaries = 0;
      const reply: FauxResponseFactory = async (context) => {
        if (JSON.stringify(context).includes(SUMMARIZER)) {
          summaries++;
          if (summaries === 1) await summarizerGate.wait;
          return fauxAssistantMessage("Summary of the work.");
        }
        return fauxAssistantMessage("ok");
      };
      faux.setResponses(Array.from({ length: 30 }, () => reply));
      const raw = createModels();
      raw.setProvider(faux.provider);
      const info = vi.fn();
      const warn = vi.fn();
      const harness = createAgentHarness({
        openStorage: () => Promise.resolve(new MemoryStorage()),
        models: withTiers(raw, {
          tiers: () => ({
            medium: {
              primary: {
                provider: "large",
                modelId: "large-model",
                thinkingLevel: "off",
              },
            },
          }),
          state: new FallbackState(),
          onSwitch: () => undefined,
        }),
        activeModel: () => tierModel("medium"),
        logger: pino({ level: "silent" }),
        redactor: { redact: (text: string) => text },
      });
      let requests = 0;
      const send = (size: number) =>
        harness.submit({
          type: "input",
          content: tokens(size),
          requestId: String(requests++),
        });
      const logged = (logger: typeof info, message: string) =>
        logger.mock.calls
          .filter(([, text]) => text === message)
          .map(([fields]) => fields as Record<string, unknown>);
      return {
        harness,
        send,
        info,
        warn,
        summarizerGate,
        summaries: () => summaries,
        logged,
        start: () =>
          harness.start([
            createCompactionLogExtension({ logger: { info, warn } }),
          ]),
      };
    }

    it("does not compact below the background threshold", async () => {
      const { harness, send, info, logged, start } = budgetSetup();
      await start();

      for (let index = 0; index < 3; index++) await send(28_000);
      await new Promise((resolve) => setTimeout(resolve, 50));

      expect(logged(info, "Compacting the agent context")).toEqual([]);
      await harness.close();
    });

    it("compacts in the background at the budget, not at the model window, and logs the size after", async () => {
      const { harness, send, info, logged, summaries, start } = budgetSetup();
      await start();

      for (let index = 0; index < 4; index++) await send(28_000);
      await vi.waitFor(() => {
        expect(summaries()).toBe(1);
      });
      await new Promise((resolve) => setTimeout(resolve, 20));
      await send(10);

      const [compacting] = logged(info, "Compacting the agent context");
      expect(compacting).toMatchObject({
        reason: "threshold",
        blocking: false,
      });
      const [after] = logged(info, "Agent context after compaction");
      expect(after?.["beforeTokens"]).toBeGreaterThan(75_000);
      expect(after?.["afterTokens"]).toBeLessThan(50_000);
      await harness.close();
    });

    it("logs a blocking compaction and the size after it", async () => {
      const { harness, send, info, logged, start } = budgetSetup();
      await start();

      for (let index = 0; index < 3; index++) await send(28_000);
      await send(85_000);

      expect(logged(info, "Compacting the agent context")).toEqual([
        expect.objectContaining({ reason: "threshold", blocking: true }),
      ]);
      const after = logged(info, "Agent context after compaction");
      expect(after).toHaveLength(1);
      expect(after[0]?.["beforeTokens"]).toBeUndefined();
      expect(after[0]?.["afterTokens"]).toBeTypeOf("number");
      await harness.close();
    });

    it("warns when a blocking compaction starts while a background compaction runs", async () => {
      const { harness, send, info, warn, logged, summarizerGate, start } =
        budgetSetup();
      const gate = Promise.withResolvers<undefined>();
      summarizerGate.wait = gate.promise;
      await start();

      for (let index = 0; index < 4; index++) await send(28_000);
      await vi.waitFor(() => {
        expect(logged(info, "Compacting the agent context")).toHaveLength(1);
      });
      await send(60_000);

      expect(
        logged(
          warn,
          "A blocking compaction started while a background compaction was running",
        ),
      ).toEqual([expect.objectContaining({ blocking: true })]);
      gate.resolve(undefined);
      await harness.close();
    });
  });
});
