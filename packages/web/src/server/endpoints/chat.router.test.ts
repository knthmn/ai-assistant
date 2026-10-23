// @vitest-environment node

import { readFile } from "node:fs/promises";

import { call } from "@orpc/server";
import { v4 } from "uuid";
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vite-plus/test";

import {
  FILE_MAX_BYTES,
  FILES_PER_MESSAGE_MAX,
} from "@/definitions/attachment.defn";
import {
  CHAT_STREAM_HEARTBEAT_MS,
  CHAT_STREAM_LIFETIME_MS,
} from "@/definitions/message.defn";
import { chatRouter } from "@/server/endpoints/chat.router";
import { agentStateStub, useTestDependencies } from "@/server/testUtils";

describe("chatRouter", () => {
  const { getContainer, nukeAppState, agentSubmissions, signedInHeaders } =
    useTestDependencies();

  afterEach(() => {
    nukeAppState();
    agentSubmissions.length = 0;
  });

  function context() {
    return {
      context: { headers: signedInHeaders(), cradle: getContainer().cradle },
    };
  }

  it("stores a sent message as a trimmed user message", async () => {
    const message = await call(
      chatRouter.send,
      { text: "  Hello  ", clientKey: v4() },
      context(),
    );

    expect(message).toMatchObject({
      author: "user",
      level: "normal",
      text: "Hello",
    });
  });

  it("submits a sent message to the agent", async () => {
    const message = await call(
      chatRouter.send,
      { text: "Hello", clientKey: v4() },
      context(),
    );

    await expect
      .poll(() => agentSubmissions)
      .toMatchObject([
        { type: "input", requestId: message.id, whenBusy: "steer" },
      ]);
  });

  it("ignores an author in the send input", async () => {
    const input = { text: "Hello", clientKey: v4(), author: "assistant" };

    const message = await call(chatRouter.send, input, context());

    expect(message.author).toBe("user");
  });

  it("stores the files of a sent message", async () => {
    const message = await call(
      chatRouter.send,
      {
        text: "",
        clientKey: v4(),
        files: [new File(["hello"], "notes.txt", { type: "text/plain" })],
      },
      context(),
    );

    expect(message.files).toEqual([
      {
        id: expect.any(String) as string,
        name: "notes.txt",
        size: 5,
        mediaType: "text/plain",
      },
    ]);
    const [file] = message.files;
    if (file === undefined) throw new Error("no file");
    await expect(
      readFile(getContainer().cradle.upload.filePath(file), "utf8"),
    ).resolves.toBe("hello");
  });

  it("rejects more files than allowed", async () => {
    const files = Array.from(
      { length: FILES_PER_MESSAGE_MAX + 1 },
      (_, index) => new File(["x"], `${String(index)}.txt`),
    );

    await expect(
      call(chatRouter.send, { text: "Hi", clientKey: v4(), files }, context()),
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });
  });

  it("rejects a file above the size limit", async () => {
    const file = new File([new Uint8Array(FILE_MAX_BYTES + 1)], "big.bin");

    await expect(
      call(
        chatRouter.send,
        { text: "Hi", clientKey: v4(), files: [file] },
        context(),
      ),
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });
  });

  it.each(["", "   ", "x".repeat(20_001)])(
    "rejects the text %#",
    async (text) => {
      await expect(
        call(chatRouter.send, { text, clientKey: v4() }, context()),
      ).rejects.toMatchObject({ code: "BAD_REQUEST" });
    },
  );

  it("lists the sent message with only the DTO keys", async () => {
    const message = await call(
      chatRouter.send,
      { text: "Hello", clientKey: v4() },
      context(),
    );

    const page = await call(chatRouter.list, {}, context());

    expect(page).toEqual({ messages: [message], hasMore: false });
    expect(Object.keys(page.messages[0] ?? {}).sort()).toEqual([
      "author",
      "clientKey",
      "createdAt",
      "files",
      "id",
      "level",
      "text",
    ]);
  });

  it("returns 50 messages by default", async () => {
    for (let index = 0; index < 51; index++) {
      getContainer().cradle.message.append({
        author: "user",
        level: "normal",
        text: String(index),
      });
    }

    const page = await call(chatRouter.list, {}, context());

    expect(page.messages).toHaveLength(50);
    expect(page.hasMore).toBe(true);
  });

  it("accepts an uppercase cursor", async () => {
    const first = await call(
      chatRouter.send,
      { text: "first", clientKey: v4() },
      context(),
    );
    const second = await call(
      chatRouter.send,
      { text: "second", clientKey: v4() },
      context(),
    );

    const page = await call(
      chatRouter.list,
      { before: second.id.toUpperCase() },
      context(),
    );

    expect(page.messages).toEqual([first]);
  });

  it("stores a resent message with the same client key once", async () => {
    const clientKey = v4();

    const first = await call(
      chatRouter.send,
      { text: "Hello", clientKey },
      context(),
    );
    const second = await call(
      chatRouter.send,
      { text: "Hello", clientKey: clientKey.toUpperCase() },
      context(),
    );

    expect(second).toEqual(first);
    expect(getContainer().cradle.message.list({ limit: 10 }).messages).toEqual([
      first,
    ]);
  });

  it.each([{ limit: 0 }, { limit: 101 }, { before: "not-a-uuid" }])(
    "rejects the query %o",
    async (query) => {
      await expect(
        call(chatRouter.list, query, context()),
      ).rejects.toMatchObject({ code: "BAD_REQUEST" });
    },
  );
});

describe("chatRouter.stream", () => {
  const { getContainer, nukeAppState, signedInHeaders } = useTestDependencies();
  let controller: AbortController;
  const opened: AsyncGenerator[] = [];

  beforeEach(() => {
    controller = new AbortController();
  });

  afterEach(async () => {
    controller.abort();
    await Promise.allSettled(opened.map((events) => events.return(undefined)));
    opened.length = 0;
    nukeAppState();
  });

  async function open(input: { after?: string } = {}) {
    const events = await call(chatRouter.stream, input, {
      context: { headers: signedInHeaders(), cradle: getContainer().cradle },
      signal: controller.signal,
    });
    opened.push(events);
    return async () => {
      const result = await events.next();
      if (result.done === true) throw new Error("stream ended");
      return result.value;
    };
  }

  function append(text: string) {
    return getContainer().cradle.message.append({
      author: "user",
      level: "normal",
      text,
    });
  }

  it("starts with the agent status", async () => {
    const next = await open();

    await expect(next()).resolves.toEqual({ type: "status", working: false });
  });

  it("sends the messages after the given id, oldest first", async () => {
    const first = append("first");
    const second = append("second");
    const third = append("third");
    const next = await open({ after: first.id.toUpperCase() });

    await next();

    await expect(next()).resolves.toEqual({ type: "message", message: second });
    await expect(next()).resolves.toEqual({ type: "message", message: third });
  });

  it("sends all messages when no id is given", async () => {
    const first = append("first");
    const next = await open();

    await next();

    await expect(next()).resolves.toEqual({ type: "message", message: first });
  });

  it("sends new messages and agent events once", async () => {
    const { chatEvents } = getContainer().cradle;
    const next = await open();
    await next();

    const live = append("live");
    chatEvents.publish("chat", { type: "messageAdded" });
    chatEvents.publish("chat", { type: "status", working: true });
    chatEvents.publish("chat", { type: "replyFailed", messageId: live.id });

    await expect(next()).resolves.toEqual({ type: "message", message: live });
    await expect(next()).resolves.toEqual({ type: "status", working: true });
    await expect(next()).resolves.toEqual({
      type: "replyFailed",
      messageId: live.id,
    });
  });

  it("sends every message once when more arrive than the event buffer holds", async () => {
    const next = await open();
    await next();

    const appended = Array.from({ length: 150 }, (_, index) =>
      append(String(index)),
    );

    const received = [];
    for (const _ of appended) received.push(await next());
    expect(received).toEqual(
      appended.map((message) => ({ type: "message", message })),
    );
  });

  it.each([100, 150])(
    "sends a backlog of %i messages after connecting",
    async (count) => {
      const appended = Array.from({ length: count }, (_, index) =>
        append(String(index)),
      );
      const next = await open();
      await next();

      const received = [];
      for (const _ of appended) received.push(await next());
      expect(received).toEqual(
        appended.map((message) => ({ type: "message", message })),
      );
    },
  );

  it("repeats the agent status as a heartbeat", async () => {
    vi.useFakeTimers();
    try {
      const next = await open();
      await next();

      await vi.advanceTimersByTimeAsync(CHAT_STREAM_HEARTBEAT_MS);

      await expect(next()).resolves.toEqual({
        type: "status",
        working: false,
      });
    } finally {
      vi.useRealTimers();
    }
  });

  it("stops listening when the request ends", async () => {
    const { chatEvents } = getContainer().cradle;
    const next = await open();
    await next();
    const pending = next();

    controller.abort();

    await expect(pending).rejects.toThrow();
    await expect.poll(() => chatEvents.size).toBe(0);
  });

  it("ends the stream after its lifetime and keeps the chat open briefly", async () => {
    vi.useFakeTimers();
    try {
      const { chatPresence } = getContainer().cradle;
      const next = await open();
      await next();
      const heartbeats = CHAT_STREAM_LIFETIME_MS / CHAT_STREAM_HEARTBEAT_MS;
      for (let index = 1; index < heartbeats; index++) {
        await vi.advanceTimersByTimeAsync(CHAT_STREAM_HEARTBEAT_MS);
        await expect(next()).resolves.toMatchObject({ type: "status" });
      }

      await vi.advanceTimersByTimeAsync(CHAT_STREAM_HEARTBEAT_MS);

      await expect(next()).rejects.toThrow("stream ended");
      expect(chatPresence.isOpen()).toBe(true);
      await vi.advanceTimersByTimeAsync(10_000);
      expect(chatPresence.isOpen()).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });

  it("marks the chat as open while a stream runs", async () => {
    const { chatPresence } = getContainer().cradle;
    const first = await open();
    await first();
    const second = await open();
    await second();

    expect(chatPresence.isOpen()).toBe(true);
    await opened[0]?.return(undefined);
    expect(chatPresence.isOpen()).toBe(true);
    const pending = second();
    controller.abort();
    await expect(pending).rejects.toThrow();

    await expect.poll(() => chatPresence.isOpen()).toBe(false);
  });

  it("stops the heartbeat when the request ends", async () => {
    vi.useFakeTimers();
    try {
      const next = await open();
      await next();
      const pending = next();
      const timers = vi.getTimerCount();

      controller.abort();
      await expect(pending).rejects.toThrow();

      expect(vi.getTimerCount()).toBe(timers - 1);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("chatRouter with a failing agent", () => {
  const { getContainer, nukeAppState, signedInHeaders } = useTestDependencies({
    agent: () => ({
      start: () => Promise.resolve(),
      submit: () => Promise.reject(new Error("agent down")),
      enqueue: () => Promise.reject(new Error("agent down")),
      configureModel: () => Promise.resolve(),
      ...agentStateStub(),
      close: () => Promise.resolve(),
    }),
  });

  afterEach(() => {
    nukeAppState();
  });

  it("still returns and stores the sent message", async () => {
    const context = {
      context: { headers: signedInHeaders(), cradle: getContainer().cradle },
    };

    const message = await call(
      chatRouter.send,
      { text: "Hello", clientKey: v4() },
      context,
    );

    expect(message).toMatchObject({
      author: "user",
      level: "normal",
      text: "Hello",
    });
    expect(getContainer().cradle.message.list({ limit: 10 }).messages).toEqual([
      message,
    ]);
  });
});
