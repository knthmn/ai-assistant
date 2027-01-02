// @vitest-environment node

import { readFile } from "node:fs/promises";

import { call } from "@orpc/server";
import { eq } from "drizzle-orm";
import { v4, v7 } from "uuid";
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
  MESSAGE_EDIT_WINDOW_MS,
  MESSAGE_SEARCH_LIMIT,
} from "@/definitions/message.defn";
import type { ChatSignal } from "@/server/cradle";
import {
  messageChangeTable,
  messageTable,
} from "@/server/database/message.schema";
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

  it("checks delivery by client key across threads without sending again", async () => {
    const clientKey = v4();
    await expect(
      call(chatRouter.delivery, { clientKey }, context()),
    ).resolves.toBeNull();
    const sent = await call(
      chatRouter.send,
      { text: "Hello", clientKey, thread: { new: {} } },
      context(),
    );
    await expect(
      call(
        chatRouter.delivery,
        { clientKey: clientKey.toUpperCase() },
        context(),
      ),
    ).resolves.toEqual(sent);
    await expect(
      call(chatRouter.delivery, { clientKey: v4() }, context()),
    ).resolves.toBeNull();
    await expect(
      call(
        chatRouter.delivery,
        { clientKey },
        {
          context: { headers: new Headers(), cradle: getContainer().cradle },
        },
      ),
    ).rejects.toMatchObject({ code: "UNAUTHORIZED" });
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
        width: null,
        height: null,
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
      "editedAt",
      "files",
      "id",
      "level",
      "linkCard",
      "readAt",
      "replyTo",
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

  it("distinguishes a replay from a stored replacement file with the same name and size", async () => {
    const clientKey = v4();
    const send = (value: string) =>
      call(
        chatRouter.send,
        { text: "File", clientKey, files: [new File([value], "notes.txt")] },
        context(),
      );
    const first = await send("a");
    expect(first.filesReplayed).toBeUndefined();
    const second = await send("b");
    expect(second).toEqual({ ...first, filesReplayed: true });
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
      mainReadUpToId: null,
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
      agents: [],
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
    chatEvents.publish("chat", { type: "status" });
    chatEvents.publish("chat", { type: "replyFailed", messageId: live.id });

    await expect(next()).resolves.toEqual({ type: "message", message: live });
    await expect(next()).resolves.toEqual({
      type: "status",
      working: false,
      agents: [],
    });
    await expect(next()).resolves.toEqual({
      type: "replyFailed",
      messageId: live.id,
    });
  });

  it("sends an edited message as an update", async () => {
    const { message } = getContainer().cradle;
    const next = await open();
    await next();
    const sent = message.append({
      author: "assistant",
      level: "normal",
      text: "Teh plan",
    });
    await expect(next()).resolves.toEqual({ type: "message", message: sent });
    await expect(next()).resolves.toMatchObject({ type: "threads" });

    message.editAssistantText({ id: sent.id, text: "The plan" });
    const [edited] = message.listByIds([sent.id]);

    await expect(next()).resolves.toEqual({
      type: "updated",
      message: edited,
    });
    expect(edited?.editedAt).toBeInstanceOf(Date);
  });

  it("sends recently edited messages as updates on connect", async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: Date.now() });
    try {
      const { message } = getContainer().cradle;
      const old = message.append({
        author: "assistant",
        level: "normal",
        text: "Old",
      });
      message.editAssistantText({ id: old.id, text: "Old!" });
      vi.advanceTimersByTime(MESSAGE_EDIT_WINDOW_MS + 1);
      const recent = message.append({
        author: "assistant",
        level: "normal",
        text: "New",
      });
      message.editAssistantText({ id: recent.id, text: "New!" });
      const events = await call(
        chatRouter.stream,
        { after: recent.id },
        {
          context: {
            headers: signedInHeaders(),
            cradle: getContainer().cradle,
          },
          signal: controller.signal,
        },
      );
      opened.push(events);

      const received: unknown[] = [];
      for (let index = 0; index < 3; index++) {
        received.push((await events.next()).value);
      }

      expect(received.slice(2)).toEqual([
        { type: "updated", message: message.listByIds([recent.id])[0] },
      ]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("sends ready link previews", async () => {
    const { chatEvents } = getContainer().cradle;
    const next = await open();
    await next();
    const preview = {
      id: v7(),
      title: "A post",
      description: "",
      siteName: "",
      image: null,
    };
    const event: ChatSignal = {
      type: "linkPreview",
      preview,
      messages: [
        {
          id: v7(),
          threadId: null,
          linkCard: {
            url: "https://example.com/post",
            domain: "example.com",
            preview,
          },
        },
      ],
    };

    chatEvents.publish("chat", event);

    await expect(next()).resolves.toEqual(event);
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
        agents: [],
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

describe("chatRouter.history", () => {
  const { getContainer, nukeAppState, signedInHeaders } = useTestDependencies();

  afterEach(nukeAppState);

  function history(input: { before?: string; limit?: number } = {}) {
    return call(chatRouter.history, input, {
      context: { headers: signedInHeaders(), cradle: getContainer().cradle },
    });
  }

  function append(text: string, thread = "main") {
    return getContainer().cradle.message.append({
      author: "user",
      level: "normal",
      text,
      thread,
    });
  }

  it("returns revision 0 without messages", async () => {
    nukeAppState();

    await expect(history()).resolves.toEqual({
      messages: [],
      hasMore: false,
      revision: 0,
    });
  });

  it("pages through the messages of all chats, newest first", async () => {
    const { message, thread } = getContainer().cradle;
    const first = append("first");
    const second = append("second", thread.create({ title: "T" }).id);
    const third = append("third");

    const page = await history({ limit: 2 });
    const added = append("added while paging");
    const rest = await history({ before: second.id, limit: 2 });

    expect(page).toMatchObject({ messages: [third, second], hasMore: true });
    expect(rest).toMatchObject({ messages: [first], hasMore: false });
    expect(message.changesAfter(page.revision, 10).messages).toEqual([added]);
  });

  it("includes messages from before the change log", async () => {
    const stored = append("old");
    getContainer()
      .cradle.database.delete(messageChangeTable)
      .where(eq(messageChangeTable.messageId, stored.id))
      .run();

    await expect(history()).resolves.toEqual({
      messages: [stored],
      hasMore: false,
      revision: 0,
    });
  });

  it("does not start link preview downloads", async () => {
    append("see https://example.com/post");
    const attach = vi.spyOn(getContainer().cradle.linkPreview, "attach");

    await history();

    expect(attach).not.toHaveBeenCalled();
    attach.mockRestore();
  });

  it("requires a session", async () => {
    await expect(
      call(
        chatRouter.history,
        {},
        {
          context: { headers: new Headers(), cradle: getContainer().cradle },
        },
      ),
    ).rejects.toMatchObject({ code: "UNAUTHORIZED" });
  });
});

describe("chatRouter.changes", () => {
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

  async function open(since: number) {
    const events = await call(
      chatRouter.changes,
      { since },
      {
        context: { headers: signedInHeaders(), cradle: getContainer().cradle },
        signal: controller.signal,
      },
    );
    opened.push(events);
    return async () => {
      const result = await events.next();
      if (result.done === true) throw new Error("stream ended");
      return result.value;
    };
  }

  async function openLive() {
    const next = await open(getContainer().cradle.message.revision());
    await expect(next()).resolves.toMatchObject({ type: "threads" });
    await expect(next()).resolves.toMatchObject({ type: "status" });
    return next;
  }

  function append(text: string, replyToId?: string) {
    return getContainer().cradle.message.append({
      author: "user",
      level: "normal",
      text,
      replyToId,
    });
  }

  it("sends missed changes once, with their newest state", async () => {
    const { message } = getContainer().cradle;
    const old = append("old");
    const since = message.revision();
    const added = append("added");
    message.markRead([old.id], new Date(1000));
    message.markRead([added.id], new Date(2000));
    const next = await open(since);
    await next();
    await next();

    await expect(next()).resolves.toEqual({
      type: "messages",
      messages: [
        { ...old, readAt: new Date(1000) },
        { ...added, readAt: new Date(2000) },
      ],
      revision: message.revision(),
    });
  });

  it("sends missed changes in batches", async () => {
    const { message } = getContainer().cradle;
    const since = message.revision();
    const sent = Array.from({ length: 150 }, (_, index) =>
      append(`message ${String(index)}`),
    );
    const next = await open(since);
    await next();
    await next();

    const first = await next();
    const second = await next();

    if (first.type !== "messages" || second.type !== "messages") {
      throw new Error("expected messages");
    }
    expect(first.messages).toHaveLength(100);
    expect([...first.messages, ...second.messages]).toEqual(sent);
    expect(second.revision).toBe(message.revision());
  });

  it("sends new messages live", async () => {
    const next = await openLive();

    const sent = append("Hi");

    await expect(next()).resolves.toMatchObject({
      type: "messages",
      messages: [sent],
    });
  });

  it("sends an edited message and the replies that quote it", async () => {
    const { message } = getContainer().cradle;
    const quoted = message.append({
      author: "assistant",
      level: "normal",
      text: "before",
    });
    const reply = append("reply", quoted.id);
    const next = await openLive();

    message.editAssistantText({ id: quoted.id, text: "after" });

    await expect(next()).resolves.toMatchObject({
      type: "messages",
      messages: [
        { id: quoted.id, text: "after" },
        { id: reply.id, replyTo: { excerpt: "after" } },
      ],
    });
  });

  it("sends moved messages and the replies that quote them", async () => {
    const { thread } = getContainer().cradle;
    const quoted = append("quoted");
    const reply = append("reply", quoted.id);
    const next = await openLive();

    const moved = thread.move([quoted.id], { new: {} });
    const threadId = moved._unsafeUnwrap().to;

    await expect(next()).resolves.toMatchObject({
      type: "messages",
      messages: [
        { id: quoted.id, threadId },
        { id: reply.id, threadId: null, replyTo: { threadId } },
      ],
    });
    await expect(next()).resolves.toMatchObject({
      type: "threads",
      threads: [{ id: threadId }],
    });
  });

  it("sends changes without an event on the next heartbeat", async () => {
    vi.useFakeTimers();
    try {
      const { message } = getContainer().cradle;
      const sent = message.append({
        author: "user",
        level: "normal",
        text: "",
        files: [
          {
            id: v7(),
            name: "photo.png",
            mediaType: "image/png",
            size: 1,
            width: null,
            height: null,
          },
        ],
      });
      const reply = append("reply", sent.id);
      const next = await openLive();
      const [file] = sent.files;
      if (file === undefined) throw new Error("no file");

      message.setAttachmentSize(file.id, { width: 4, height: 3 });
      await vi.advanceTimersByTimeAsync(CHAT_STREAM_HEARTBEAT_MS);

      await expect(next()).resolves.toMatchObject({
        type: "messages",
        messages: [
          { id: sent.id, files: [{ width: 4, height: 3 }] },
          { id: reply.id, replyTo: { file: { width: 4, height: 3 } } },
        ],
      });
      await expect(next()).resolves.toMatchObject({ type: "status" });
    } finally {
      vi.useRealTimers();
    }
  });

  it("sends failed replies", async () => {
    const next = await openLive();
    const event: ChatSignal = { type: "replyFailed", messageId: v7() };

    getContainer().cradle.chatEvents.publish("chat", event);

    await expect(next()).resolves.toEqual(event);
  });

  it("sends a reset and ends when the revision is not known", async () => {
    const next = await open(getContainer().cradle.message.revision() + 1);

    await expect(next()).resolves.toEqual({ type: "reset" });
    await expect(next()).rejects.toThrow("stream ended");
    expect(getContainer().cradle.chatPresence.isOpen()).toBe(false);
  });

  it("ends after its lifetime and keeps the chat open briefly", async () => {
    vi.useFakeTimers();
    try {
      const { chatPresence } = getContainer().cradle;
      const next = await openLive();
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

    await expect(next()).resolves.toEqual({
      mainUnread: false,
      threads: [],
      status: { working: false, agents: [] },
    });
    expect(chatPresence.isOpen()).toBe(false);

    chatEvents.publish("chat", { type: "status" });
    const reply = message.append({
      author: "assistant",
      level: "normal",
      text: "Hi",
    });
    await expect(next()).resolves.toEqual({
      mainUnread: true,
      threads: [],
      status: { working: false, agents: [] },
    });

    chatEvents.publish("chat", { type: "messageAdded" });
    thread.markRead("main", reply.id);
    await expect(next()).resolves.toEqual({
      mainUnread: false,
      threads: [],
      status: { working: false, agents: [] },
    });
  });

  it("sends the threads when one becomes unread", async () => {
    const { chatEvents, message, thread } = getContainer().cradle;
    const created = thread.create({});
    const next = await open();
    await expect(next()).resolves.toMatchObject({
      threads: [{ id: created.id, unread: false }],
    });

    message.append({
      author: "assistant",
      level: "normal",
      text: "Done",
      thread: created.id,
    });
    chatEvents.publish("chat", { type: "messageAdded" });

    await expect(next()).resolves.toMatchObject({
      mainUnread: false,
      threads: [{ id: created.id, unread: true }],
    });
  });

  it("names archived threads", async () => {
    const { message, thread } = getContainer().cradle;
    const created = thread.create({ title: "Old trip" });
    message.append({
      author: "user",
      level: "normal",
      text: "Hi",
      thread: created.id,
    });
    thread.update(created.id, { archived: true });
    const next = await open();

    await expect(next()).resolves.toMatchObject({
      threads: [{ id: created.id, title: "Old trip" }],
    });
  });

  it("sends the live status of the agents when it changes", async () => {
    const { agentLiveStatus, chatEvents } = getContainer().cradle;
    const next = await open();
    await next();
    const status = {
      name: "flights",
      threadId: "0198f2a0-0000-7000-8000-000000000000",
      title: "Comparing flights",
      step: "Checking prices",
      detail: null,
      startedAt: new Date(0),
      reporting: false,
      id: "flights",
    };
    const list = vi.spyOn(agentLiveStatus, "list").mockReturnValue([status]);
    try {
      chatEvents.publish("chat", { type: "status" });

      await expect(next()).resolves.toMatchObject({
        status: { working: false, agents: [status] },
      });
    } finally {
      list.mockRestore();
    }
  });

  it("sends only the unread state and the live status on a heartbeat without changes", async () => {
    vi.useFakeTimers();
    try {
      const next = await open();
      await next();

      await vi.advanceTimersByTimeAsync(CHAT_STREAM_HEARTBEAT_MS);

      await expect(next()).resolves.toEqual({
        mainUnread: false,
        status: { working: false, agents: [] },
      });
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
      abortTask: () => Promise.resolve(),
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

  it("sends a reply that quotes a message of another thread", async () => {
    const trip = getContainer().cradle.thread.create({ title: "Trip" });
    const original = await call(
      chatRouter.send,
      {
        text: `Look at\nthis ${"x".repeat(300)}`,
        clientKey: v4(),
        thread: trip.id,
        files: [new File(["png"], "photo.png", { type: "image/png" })],
      },
      context(),
    );

    const reply = await call(
      chatRouter.send,
      { text: "Nice", clientKey: v4(), replyTo: original.id.toUpperCase() },
      context(),
    );

    const quote = {
      id: original.id,
      author: "user",
      excerpt: expect.stringMatching(/^Look at this x+…$/u) as string,
      threadId: trip.id,
      file: original.files[0],
    };
    expect(reply.replyTo).toEqual(quote);
    expect(Array.from(reply.replyTo?.excerpt ?? "")).toHaveLength(200);
    const page = await call(chatRouter.list, {}, context());
    expect(page.messages[0]?.replyTo).toEqual(quote);
    expect(original.replyTo).toBeNull();
  });

  it("rejects a reply to an unknown message", async () => {
    await expect(
      call(
        chatRouter.send,
        { text: "Hi", clientKey: v4(), replyTo: missing },
        context(),
      ),
    ).rejects.toMatchObject({ code: "MESSAGE_NOT_FOUND" });
    await expect(call(chatRouter.list, {}, context())).resolves.toEqual({
      messages: [],
      hasMore: false,
    });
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
      { messageIds: [message.id], to: { new: {} } },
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
      { messageIds: [reply.id], to: moved.threadId ?? "" },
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
      { messageIds: [later.id], to: moved.threadId ?? "" },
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

  it("moves several messages and marks the newest one read", async () => {
    const { message } = getContainer().cradle;
    const first = message.append({
      author: "user",
      level: "normal",
      text: "First",
    });
    const second = message.append({
      author: "assistant",
      level: "normal",
      text: "Second",
    });

    const moved = await call(
      chatRouter.moveMessage,
      { messageIds: [second.id, first.id], to: { new: {} } },
      context(),
    );

    await expect(
      call(chatRouter.thread, { id: moved.threadId ?? "" }, context()),
    ).resolves.toMatchObject({
      unread: false,
      messageCount: 2,
      readUpToId: second.id,
    });
    await expect(
      call(chatRouter.locate, { messageId: first.id }, context()),
    ).resolves.toEqual({ found: true, threadId: moved.threadId });
  });

  it("rejects an empty move", async () => {
    await expect(
      call(chatRouter.moveMessage, { messageIds: [], to: "main" }, context()),
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });
  });

  it("reports a missing message to move", async () => {
    await expect(
      call(
        chatRouter.moveMessage,
        { messageIds: [missing], to: "main" },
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
        mainReadUpToId: null,
      });
      await next();
      const { thread, message } = getContainer().cradle;
      const created = thread.create({ title: "T" });
      await expect(next()).resolves.toEqual({
        type: "threads",
        threads: [created],
        mainUnread: false,
        mainReadUpToId: null,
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
        threads: [{ id: created.id, unread: false, readUpToId: reply.id }],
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
        mainReadUpToId: mainReply.id,
      });
    } finally {
      controller.abort();
      await events.return(undefined);
    }
  });
});

describe("chatRouter.media", () => {
  const { getContainer, nukeAppState, signedInHeaders } = useTestDependencies();
  const PNG = Uint8Array.from([
    0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0,
  ]);

  afterEach(() => {
    nukeAppState();
  });

  function context() {
    return {
      context: { headers: signedInHeaders(), cradle: getContainer().cradle },
    };
  }

  async function post(
    files: { name: string; type?: string; bytes?: Uint8Array }[],
    options: { text?: string; thread?: string } = {},
  ) {
    const { upload, message } = getContainer().cradle;
    const staged = (
      await upload.stage(
        files.map((file) => ({
          name: file.name,
          type: file.type,
          chunks: (async function* () {
            await Promise.resolve();
            yield file.bytes ?? new TextEncoder().encode("x");
          })(),
        })),
      )
    )._unsafeUnwrap();
    return message.append({
      author: "user",
      level: "normal",
      text: options.text ?? "",
      thread: options.thread ?? "main",
      files: staged,
    });
  }

  function ids(page: { items: { id: string }[] }) {
    return page.items.map((item) => item.id);
  }

  it("lists the files of a scope in message and position order", async () => {
    const thread = getContainer().cradle.thread.create({ title: "Trip" });
    const first = await post(
      [
        { name: "a.png", bytes: PNG },
        { name: "b.txt", type: "text/plain" },
      ],
      { text: "First\n\nmessage" },
    );
    await post([{ name: "c.png", bytes: PNG }], { thread: thread.id });
    const third = await post([{ name: "d.pdf", type: "application/pdf" }]);

    const main = await call(chatRouter.media, { scope: "main" }, context());
    expect(ids(main)).toEqual([
      ...first.files.map((file) => file.id),
      ...third.files.map((file) => file.id),
    ]);
    expect(main).toMatchObject({ scope: "main", offset: 0, total: 3 });
    expect(main.items[0]).toMatchObject({
      name: "a.png",
      mediaType: "image/png",
      messageId: first.id,
      threadId: null,
      author: "user",
      excerpt: "First message",
    });

    const all = await call(chatRouter.media, { scope: "all" }, context());
    expect(all.total).toBe(4);
    const inThread = await call(
      chatRouter.media,
      { scope: thread.id },
      context(),
    );
    expect(inThread.items.map((item) => item.name)).toEqual(["c.png"]);
  });

  it("filters by kind", async () => {
    await post([
      { name: "a.png", bytes: PNG },
      { name: "b.txt", type: "text/plain" },
      { name: "c.pdf", type: "application/pdf" },
      { name: "d.svg", type: "image/svg+xml" },
      { name: "e.mp4", type: "video/mp4" },
    ]);

    async function names(
      kinds: ("image" | "text" | "pdf" | "other" | "video")[],
    ) {
      const page = await call(
        chatRouter.media,
        { scope: "main", kinds },
        context(),
      );
      return page.items.map((item) => item.name);
    }

    await expect(names(["image"])).resolves.toEqual(["a.png"]);
    await expect(names(["text", "pdf"])).resolves.toEqual(["b.txt", "c.pdf"]);
    await expect(names(["other"])).resolves.toEqual(["d.svg"]);
    await expect(names(["video"])).resolves.toEqual(["e.mp4"]);
  });

  it("pages around a file and then before and after it", async () => {
    const messages = [];
    for (let index = 0; index < 7; index += 1) {
      messages.push(await post([{ name: `${String(index)}.png`, bytes: PNG }]));
    }
    const all = messages.map((message) => message.files[0]?.id ?? "");

    const around = await call(
      chatRouter.media,
      { around: all[3], limit: 3 },
      context(),
    );
    expect(ids(around)).toEqual(all.slice(2, 5));
    expect(around).toMatchObject({ scope: "main", offset: 2, total: 7 });

    const before = await call(
      chatRouter.media,
      { scope: "main", before: all[2], limit: 3 },
      context(),
    );
    expect(ids(before)).toEqual(all.slice(0, 2));
    expect(before.offset).toBe(0);

    const after = await call(
      chatRouter.media,
      { scope: "main", after: all[4], limit: 3 },
      context(),
    );
    expect(ids(after)).toEqual(all.slice(5, 7));
    expect(after.offset).toBe(5);

    const atEnd = await call(
      chatRouter.media,
      { around: all[6], limit: 3 },
      context(),
    );
    expect(ids(atEnd)).toEqual(all.slice(4, 7));
  });

  it("follows a moved message to its thread", async () => {
    const { thread } = getContainer().cradle;
    const message = await post([{ name: "a.png", bytes: PNG }]);
    const target = thread.create({ title: "Moved" });
    thread.move([message.id], target.id);
    const [file] = message.files;

    const around = await call(
      chatRouter.media,
      { around: file?.id },
      context(),
    );
    expect(around).toMatchObject({
      scope: target.id,
      items: [{ id: file?.id, threadId: target.id }],
    });
    await expect(
      call(chatRouter.media, { scope: "main" }, context()),
    ).resolves.toMatchObject({ items: [], total: 0 });
  });

  it("filters by file name, sender and date", async () => {
    const { database, message } = getContainer().cradle;
    const old = await post([
      { name: "holiday-beach.png", bytes: PNG },
      { name: "notes.txt", type: "text/plain" },
    ]);
    database
      .update(messageTable)
      .set({ createdAt: new Date("2025-03-15T10:00:00Z") })
      .where(eq(messageTable.id, old.id))
      .run();
    const staged = (
      await getContainer().cradle.upload.stage([
        {
          name: "holiday-report.pdf",
          type: "application/pdf",
          chunks: (async function* () {
            await Promise.resolve();
            yield new TextEncoder().encode("x");
          })(),
        },
      ])
    )._unsafeUnwrap();
    message.append({
      author: "assistant",
      level: "normal",
      text: "",
      files: staged,
    });

    async function names(input: Record<string, unknown>) {
      const page = await call(
        chatRouter.media,
        { scope: "all", ...input },
        context(),
      );
      return page.items.map((item) => item.name);
    }

    await expect(names({ query: "holiday" })).resolves.toEqual([
      "holiday-beach.png",
      "holiday-report.pdf",
    ]);
    await expect(names({ query: "  " })).resolves.toHaveLength(3);
    await expect(names({ query: "zz" })).resolves.toEqual([]);
    await expect(
      names({ query: "holiday", kinds: ["image"] }),
    ).resolves.toEqual(["holiday-beach.png"]);
    await expect(names({ author: "assistant" })).resolves.toEqual([
      "holiday-report.pdf",
    ]);
    await expect(
      names({
        from: new Date("2025-03-01T00:00:00Z"),
        to: new Date("2025-04-01T00:00:00Z"),
      }),
    ).resolves.toEqual(["holiday-beach.png", "notes.txt"]);
    const filtered = await call(
      chatRouter.media,
      { scope: "all", query: "holiday", limit: 1 },
      context(),
    );
    expect(filtered).toMatchObject({ total: 2, offset: 1 });
    const anchored = await call(
      chatRouter.media,
      {
        scope: "all",
        query: "holiday",
        around: old.files[0]?.id,
      },
      context(),
    );
    expect(anchored.items.map((item) => item.name)).toEqual([
      "holiday-beach.png",
      "holiday-report.pdf",
    ]);
  });

  it("lists links with the same scope and filters", async () => {
    const { message, thread } = getContainer().cradle;
    const trip = thread.create({ title: "Trip" });
    message.append({
      author: "user",
      level: "normal",
      text: "[Map](https://maps.example.com/route)",
      thread: trip.id,
    });
    message.append({
      author: "assistant",
      level: "normal",
      text: "https://example.com/weather",
    });

    const inThread = await call(
      chatRouter.links,
      { scope: trip.id },
      context(),
    );
    expect(inThread).toEqual({
      items: [
        {
          id: expect.any(String) as string,
          url: "https://maps.example.com/route",
          title: "Map",
          domain: "maps.example.com",
          previewId: expect.any(String) as string,
          preview: null,
          messageId: expect.any(String) as string,
          threadId: trip.id,
          author: "user",
          createdAt: expect.any(Date) as Date,
        },
      ],
      hasMore: false,
      total: 1,
    });
    const searched = await call(
      chatRouter.links,
      { scope: "all", query: "weather", author: "assistant" },
      context(),
    );
    expect(searched.items.map((item) => item.url)).toEqual([
      "https://example.com/weather",
    ]);
  });

  it("rejects an unknown file or one outside the filter", async () => {
    const message = await post([{ name: "b.txt", type: "text/plain" }]);

    await expect(
      call(
        chatRouter.media,
        { around: "0198f2a0-0000-7000-8000-000000000000" },
        context(),
      ),
    ).rejects.toMatchObject({ code: "ATTACHMENT_NOT_FOUND" });
    await expect(
      call(
        chatRouter.media,
        { around: message.files[0]?.id, kinds: ["image"] },
        context(),
      ),
    ).rejects.toMatchObject({ code: "ATTACHMENT_NOT_FOUND" });
  });
});

describe("chatRouter.search", () => {
  const { getContainer, nukeAppState, signedInHeaders } = useTestDependencies();

  afterEach(() => {
    nukeAppState();
  });

  function context() {
    return {
      context: { headers: signedInHeaders(), cradle: getContainer().cradle },
    };
  }

  function post(text: string, thread = "main") {
    return getContainer().cradle.message.append({
      author: "assistant",
      level: "normal",
      text,
      thread,
      files: [],
    });
  }

  it("returns the matches of one thread, newest first", async () => {
    const trip = getContainer().cradle.thread.create({ title: "Trip" });
    const first = post("Dentist on Friday");
    post("Lunch");
    post("Dentist in the trip thread", trip.id);
    const second = post("Call the DENTIST back");

    await expect(
      call(chatRouter.search, { scope: "main", query: "dentist" }, context()),
    ).resolves.toEqual({ ids: [second.id, first.id], total: 2 });
    await expect(
      call(chatRouter.search, { scope: trip.id, query: "dentist" }, context()),
    ).resolves.toMatchObject({ total: 1 });
    await expect(
      call(chatRouter.search, { scope: "main", query: "dinner" }, context()),
    ).resolves.toEqual({ ids: [], total: 0 });
  });

  it("matches short terms and any of several words", async () => {
    const short = post("Go to 田中");
    const lunch = post("Lunch at noon");

    await expect(
      call(chatRouter.search, { scope: "main", query: "田中" }, context()),
    ).resolves.toEqual({ ids: [short.id], total: 1 });
    await expect(
      call(
        chatRouter.search,
        { scope: "main", query: "田中 lunch" },
        context(),
      ),
    ).resolves.toEqual({ ids: [lunch.id, short.id], total: 2 });
  });

  it("returns at most the limit and the full total", async () => {
    const { database } = getContainer().cradle;
    database
      .insert(messageTable)
      .values(
        Array.from({ length: MESSAGE_SEARCH_LIMIT + 2 }, () => ({
          id: v7(),
          author: "assistant" as const,
          level: "normal" as const,
          text: "status report",
          threadId: null,
          createdAt: new Date(),
        })),
      )
      .run();

    const result = await call(
      chatRouter.search,
      { scope: "main", query: "report" },
      context(),
    );

    expect(result.ids).toHaveLength(MESSAGE_SEARCH_LIMIT);
    expect(result.total).toBe(MESSAGE_SEARCH_LIMIT + 2);
    expect(result.ids).toEqual([...result.ids].sort().reverse());
  });

  it("rejects an empty query", async () => {
    await expect(
      call(chatRouter.search, { scope: "main", query: "  " }, context()),
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });
  });
});
