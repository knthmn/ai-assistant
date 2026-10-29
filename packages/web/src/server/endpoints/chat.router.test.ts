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
      "readAt",
      "text",
      "threadId",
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
    const next = async () => {
      const result = await events.next();
      if (result.done === true) throw new Error("stream ended");
      return result.value;
    };
    await expect(next()).resolves.toEqual({
      type: "threads",
      threads: [],
      mainUnread: false,
    });
    return next;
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

    await expect(next()).resolves.toEqual({
      type: "status",
      working: false,
      subagents: 0,
    });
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
    chatEvents.publish("chat", { type: "status", working: true, subagents: 1 });
    chatEvents.publish("chat", { type: "replyFailed", messageId: live.id });

    await expect(next()).resolves.toEqual({ type: "message", message: live });
    await expect(next()).resolves.toEqual({
      type: "status",
      working: true,
      subagents: 1,
    });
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
        subagents: 0,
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

  it("sends the recently read messages on connect and new reads live", async () => {
    const { message } = getContainer().cradle;
    const first = append("first");
    const second = append("second");
    const readAt = new Date(1000);
    message.markRead([first.id], readAt);
    const next = await open({ after: second.id });
    await next();

    await expect(next()).resolves.toEqual({
      type: "read",
      messages: [{ id: first.id, readAt }],
    });

    const later = new Date(2000);
    message.markRead([second.id], later);
    await expect(next()).resolves.toEqual({
      type: "read",
      messages: [{ id: second.id, readAt: later }],
    });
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

describe("chatRouter.summary", () => {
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

  async function open() {
    const events = await call(chatRouter.summary, undefined, {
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

  it("sends the summary and its changes without counting as an open chat", async () => {
    const { chatEvents, chatPresence, message, thread } = getContainer().cradle;
    const next = await open();

    await expect(next()).resolves.toEqual({ unread: false });
    expect(chatPresence.isOpen()).toBe(false);

    chatEvents.publish("chat", { type: "status", working: true, subagents: 1 });
    const reply = message.append({
      author: "assistant",
      level: "normal",
      text: "Hi",
    });
    await expect(next()).resolves.toEqual({ unread: true });

    chatEvents.publish("chat", { type: "messageAdded" });
    thread.markRead("main", reply.id);
    await expect(next()).resolves.toEqual({ unread: false });
  });

  it("sends the summary again on each heartbeat", async () => {
    vi.useFakeTimers();
    try {
      const next = await open();
      await next();

      await vi.advanceTimersByTimeAsync(CHAT_STREAM_HEARTBEAT_MS);

      await expect(next()).resolves.toEqual({ unread: false });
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
      ...agentStateStub(),
      abortConversation: () => Promise.resolve(),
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

describe("chatRouter threads", () => {
  const { getContainer, nukeAppState, signedInHeaders } = useTestDependencies();
  const missing = "0198f2a0-0000-7000-8000-000000000000";

  afterEach(() => {
    nukeAppState();
  });

  function context() {
    return {
      context: { headers: signedInHeaders(), cradle: getContainer().cradle },
    };
  }

  it("sends a message into a thread and lists it there", async () => {
    const thread = getContainer().cradle.thread.create({ title: "Trip" });

    const message = await call(
      chatRouter.send,
      { text: "Hi", clientKey: v4(), thread: thread.id },
      context(),
    );

    expect(message.threadId).toBe(thread.id);
    await expect(
      call(chatRouter.list, { thread: thread.id }, context()),
    ).resolves.toEqual({ messages: [message], hasMore: false });
    await expect(call(chatRouter.list, {}, context())).resolves.toEqual({
      messages: [],
      hasMore: false,
    });
  });

  it("creates a thread with the first message", async () => {
    const message = await call(
      chatRouter.send,
      { text: "Hi", clientKey: v4(), thread: { new: {} } },
      context(),
    );

    const threads = await call(chatRouter.threads, {}, context());
    expect(threads).toMatchObject([
      { id: message.threadId, title: "", firstMessageId: message.id },
    ]);
  });

  it("rejects a message to an unknown thread", async () => {
    await expect(
      call(
        chatRouter.send,
        { text: "Hi", clientKey: v4(), thread: missing },
        context(),
      ),
    ).rejects.toMatchObject({ code: "THREAD_NOT_FOUND" });
  });

  it("renames, archives and reads a thread", async () => {
    const { thread, message } = getContainer().cradle;
    const created = thread.create({});
    const reply = message.append({
      author: "assistant",
      level: "normal",
      text: "Hi",
      thread: created.id,
    });

    await call(
      chatRouter.updateThread,
      { id: created.id, title: "Named", archived: true },
      context(),
    );
    await call(
      chatRouter.markThreadRead,
      { id: created.id, upToId: reply.id },
      context(),
    );

    await expect(
      call(chatRouter.thread, { id: created.id }, context()),
    ).resolves.toMatchObject({ title: "Named", unread: false });

    const mainReply = getContainer().cradle.message.append({
      author: "assistant",
      level: "normal",
      text: "Main",
    });
    expect(getContainer().cradle.thread.mainUnread()).toBe(true);
    await call(
      chatRouter.markThreadRead,
      { id: "main", upToId: mainReply.id },
      context(),
    );
    expect(getContainer().cradle.thread.mainUnread()).toBe(false);
    await expect(
      call(chatRouter.threads, { archived: true }, context()),
    ).resolves.toHaveLength(1);
  });

  it("reports an unknown thread", async () => {
    await expect(
      call(chatRouter.thread, { id: missing }, context()),
    ).rejects.toMatchObject({ code: "THREAD_NOT_FOUND" });
    await expect(
      call(chatRouter.updateThread, { id: missing, title: "x" }, context()),
    ).rejects.toMatchObject({ code: "THREAD_NOT_FOUND" });
  });

  it("moves a message to a new thread and locates it", async () => {
    const message = getContainer().cradle.message.append({
      author: "user",
      level: "normal",
      text: "Topic",
    });

    const moved = await call(
      chatRouter.moveMessage,
      { messageId: message.id, to: { new: {} } },
      context(),
    );

    expect(moved.threadId).not.toBeNull();
    const reply = getContainer().cradle.message.append({
      author: "assistant",
      level: "normal",
      text: "Seen reply",
    });
    await call(
      chatRouter.moveMessage,
      { messageId: reply.id, to: moved.threadId ?? "" },
      context(),
    );
    await expect(
      call(chatRouter.thread, { id: moved.threadId ?? "" }, context()),
    ).resolves.toMatchObject({ unread: false, messageCount: 2 });

    const unseen = getContainer().cradle.message.append({
      author: "assistant",
      level: "normal",
      text: "Unseen",
      thread: moved.threadId ?? "",
    });
    const later = getContainer().cradle.message.append({
      author: "user",
      level: "normal",
      text: "Later",
    });
    await call(
      chatRouter.moveMessage,
      { messageId: later.id, to: moved.threadId ?? "" },
      context(),
    );
    expect(unseen.id < later.id).toBe(true);
    await expect(
      call(chatRouter.thread, { id: moved.threadId ?? "" }, context()),
    ).resolves.toMatchObject({ unread: true });
    await expect(
      call(chatRouter.locate, { messageId: message.id }, context()),
    ).resolves.toEqual({ found: true, threadId: moved.threadId });
    await expect(
      call(chatRouter.locate, { messageId: missing }, context()),
    ).resolves.toEqual({ found: false, threadId: null });
  });

  it("reports a missing message to move", async () => {
    await expect(
      call(
        chatRouter.moveMessage,
        { messageId: missing, to: "main" },
        context(),
      ),
    ).rejects.toMatchObject({ code: "MESSAGE_NOT_FOUND" });
  });

  it("streams moves and thread changes", async () => {
    const controller = new AbortController();
    const events = await call(
      chatRouter.stream,
      {},
      { ...context(), signal: controller.signal },
    );
    const next = async () => (await events.next()).value;
    try {
      await expect(next()).resolves.toEqual({
        type: "threads",
        threads: [],
        mainUnread: false,
      });
      await next();
      const { thread, message } = getContainer().cradle;
      const created = thread.create({ title: "T" });
      await expect(next()).resolves.toEqual({
        type: "threads",
        threads: [created],
        mainUnread: false,
      });
      const sent = message.append({
        author: "user",
        level: "normal",
        text: "Hi",
      });
      await expect(next()).resolves.toEqual({ type: "message", message: sent });

      thread.move([sent.id], created.id);

      await expect(next()).resolves.toEqual({
        type: "moved",
        messages: [{ ...sent, threadId: created.id }],
        from: ["main"],
        to: created.id,
      });
      await expect(next()).resolves.toMatchObject({
        type: "threads",
        threads: [{ id: created.id, messageCount: 1 }],
      });

      const reply = message.append({
        author: "assistant",
        level: "normal",
        text: "Reply",
        thread: created.id,
      });
      await expect(next()).resolves.toEqual({
        type: "message",
        message: reply,
      });
      await expect(next()).resolves.toMatchObject({
        type: "threads",
        threads: [{ id: created.id, lastMessageId: reply.id, unread: true }],
      });

      thread.markRead(created.id, reply.id);
      await expect(next()).resolves.toMatchObject({
        type: "threads",
        threads: [{ id: created.id, unread: false }],
      });

      const mainReply = message.append({
        author: "assistant",
        level: "normal",
        text: "Main reply",
      });
      await expect(next()).resolves.toEqual({
        type: "message",
        message: mainReply,
      });
      await expect(next()).resolves.toMatchObject({
        type: "threads",
        mainUnread: true,
      });

      thread.markRead("main", mainReply.id);
      await expect(next()).resolves.toMatchObject({
        type: "threads",
        mainUnread: false,
      });
    } finally {
      controller.abort();
      await events.return(undefined);
    }
  });
});
