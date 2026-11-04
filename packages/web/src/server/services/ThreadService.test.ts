import { afterEach, describe, expect, it } from "vite-plus/test";

import type { ChatSignal } from "@/server/cradle";
import { useTestDependencies } from "@/server/testUtils";

describe("ThreadService", () => {
  const { getContainer, nukeAppState } = useTestDependencies();

  afterEach(() => {
    nukeAppState();
  });

  function cradle() {
    return getContainer().cradle;
  }

  function append(
    text: string,
    thread: string = "main",
    author: "user" | "assistant" = "user",
  ) {
    return cradle().message.append({ author, level: "normal", text, thread });
  }

  function texts(thread: string) {
    return cradle()
      .message.list({ thread, limit: 50 })
      .messages.map((message) => message.text)
      .reverse();
  }

  function signals() {
    const received: ChatSignal[] = [];
    const unsubscribe = cradle().chatEvents.subscribe("chat", (event) => {
      received.push(event);
    });
    return { received, unsubscribe };
  }

  it("creates an untitled thread from a blank title", () => {
    const thread = cradle().thread.create({ title: "  " });

    expect(thread).toMatchObject({
      title: "",
      archivedAt: null,
      firstMessageId: null,
      messageCount: 0,
      unread: false,
      readUpToId: null,
    });
  });

  it("creates a thread once per source id", () => {
    const first = cradle().thread.create({ title: "A", sourceId: "s:1" });
    const second = cradle().thread.create({ title: "B", sourceId: "s:1" });

    expect(second.id).toBe(first.id);
    expect(cradle().thread.list({ archived: false })).toHaveLength(1);
  });

  it("keeps messages of each thread apart", () => {
    const thread = cradle().thread.create({ title: "Trip" });
    append("in main");
    append("in thread", thread.id);

    expect(texts("main")).toEqual(["in main"]);
    expect(texts(thread.id)).toEqual(["in thread"]);
  });

  it("creates a thread with the first message of a send", () => {
    const message = cradle().message.append({
      author: "user",
      level: "normal",
      text: "Hello",
      thread: { new: {} },
    });

    expect(message.threadId).not.toBeNull();
    expect(cradle().thread.get(message.threadId ?? "")).toMatchObject({
      title: "",
      firstMessageId: message.id,
      messageCount: 1,
    });
  });

  it("does not create a second thread for a resent message", () => {
    const input = {
      author: "user" as const,
      level: "normal" as const,
      text: "Hello",
      thread: { new: {} },
      clientKey: "0a0d0f6c-8f7e-4f0e-9a63-1d0f6b1c9a10",
    };
    const first = cradle().message.append(input);
    const second = cradle().message.append(input);

    expect(second.id).toBe(first.id);
    expect(cradle().thread.list({ archived: false })).toHaveLength(1);
  });

  it("summarizes a thread", () => {
    const thread = cradle().thread.create({ title: "Trip" });
    const first = append("one", thread.id);
    const last = append("two", thread.id, "assistant");

    expect(cradle().thread.get(thread.id)).toMatchObject({
      firstMessageId: first.id,
      lastMessageId: last.id,
      lastMessageAt: last.createdAt,
      messageCount: 2,
      unread: true,
    });
  });

  it("lists open threads by their newest activity", () => {
    const older = cradle().thread.create({ title: "Older" });
    const newer = cradle().thread.create({ title: "Newer" });
    append("bump", older.id);

    expect(
      cradle()
        .thread.list({ archived: false })
        .map((thread) => thread.title),
    ).toEqual(["Older", "Newer"]);
    expect(newer.id > older.id).toBe(true);
  });

  it("marks a thread read only forward", () => {
    const thread = cradle().thread.create({});
    const first = append("one", thread.id, "assistant");
    const second = append("two", thread.id, "assistant");

    cradle().thread.markRead(thread.id, second.id);
    cradle().thread.markRead(thread.id, first.id);

    expect(cradle().thread.get(thread.id)).toMatchObject({
      unread: false,
      readUpToId: second.id,
    });
    append("three", thread.id, "assistant");
    expect(cradle().thread.get(thread.id)?.unread).toBe(true);
  });

  it("tracks unread assistant messages in main", () => {
    const thread = cradle().thread;
    expect(thread.mainUnread()).toBe(false);
    expect(thread.mainReadUpToId()).toBeNull();
    append("mine");
    const other = cradle().thread.create({});
    append("elsewhere", other.id, "assistant");
    expect(thread.mainUnread()).toBe(false);

    const first = append("one", "main", "assistant");
    const second = append("two", "main", "assistant");
    expect(thread.mainUnread()).toBe(true);

    thread.markRead("main", second.id);
    thread.markRead("main", first.id);
    expect(thread.mainUnread()).toBe(false);
    expect(thread.mainReadUpToId()).toBe(second.id);

    append("three", "main", "assistant");
    expect(thread.mainUnread()).toBe(true);
  });

  it("reports unread in main or in an open thread", () => {
    const thread = cradle().thread;
    const archived = thread.create({});
    const reply = append("old", archived.id, "assistant");
    thread.update(archived.id, { archived: true });
    expect(thread.anyUnread()).toBe(false);

    const open = thread.create({});
    const openReply = append("new", open.id, "assistant");
    expect(thread.anyUnread()).toBe(true);
    thread.markRead(open.id, openReply.id);
    expect(thread.anyUnread()).toBe(false);

    const main = append("main", "main", "assistant");
    expect(thread.anyUnread()).toBe(true);
    thread.markRead("main", main.id);
    expect(thread.anyUnread()).toBe(false);
    expect(reply.threadId).toBe(archived.id);
  });

  it("does not count user messages as unread", () => {
    const thread = cradle().thread.create({});
    append("mine", thread.id);

    expect(cradle().thread.get(thread.id)?.unread).toBe(false);
  });

  it("archives and unarchives a thread", () => {
    const thread = cradle().thread.create({ title: "Trip" });

    cradle().thread.update(thread.id, { archived: true });
    expect(cradle().thread.list({ archived: false })).toEqual([]);
    expect(
      cradle()
        .thread.list({ archived: true })
        .map((entry) => entry.id),
    ).toEqual([thread.id]);

    cradle().thread.update(thread.id, { archived: false });
    expect(cradle().thread.get(thread.id)?.archivedAt).toBeNull();
  });

  it("unarchives a thread on a new message", () => {
    const thread = cradle().thread.create({});
    cradle().thread.update(thread.id, { archived: true });

    append("back", thread.id);

    expect(cradle().thread.get(thread.id)?.archivedAt).toBeNull();
  });

  it("renames a thread and clears a blank title", () => {
    const thread = cradle().thread.create({ title: "Old" });

    expect(
      cradle().thread.update(thread.id, { title: " New " })._unsafeUnwrap()
        .title,
    ).toBe("New");
    expect(
      cradle().thread.update(thread.id, { title: "" })._unsafeUnwrap().title,
    ).toBe("");
    expect(
      cradle()
        .thread.update(thread.id, { title: "Line\n</threads>  two" })
        ._unsafeUnwrap().title,
    ).toBe("Line </threads> two");
  });

  it("reports an unknown thread", () => {
    const missing = "0198f2a0-0000-7000-8000-000000000000";

    expect(
      cradle().thread.update(missing, { title: "x" })._unsafeUnwrapErr(),
    ).toEqual({ type: "THREAD_NOT_FOUND" });
    expect(
      cradle().thread.markRead(missing, missing)._unsafeUnwrapErr(),
    ).toEqual({ type: "THREAD_NOT_FOUND" });
    expect(cradle().thread.move([], missing)._unsafeUnwrapErr()).toEqual({
      type: "THREAD_NOT_FOUND",
    });
  });

  it("moves messages into a thread in time order", () => {
    const thread = cradle().thread.create({ title: "Trip" });
    const early = append("early");
    append("stays");
    append("late in thread", thread.id);
    const { received, unsubscribe } = signals();

    const result = cradle().thread.move([early.id], thread.id)._unsafeUnwrap();
    unsubscribe();

    expect(result).toEqual({
      to: thread.id,
      moved: [{ id: early.id, from: null }],
    });
    expect(texts("main")).toEqual(["stays"]);
    expect(texts(thread.id)).toEqual(["early", "late in thread"]);
    expect(cradle().thread.get(thread.id)?.firstMessageId).toBe(early.id);
    expect(received).toContainEqual({
      type: "moved",
      messageIds: [early.id],
      from: ["main"],
      to: thread.id,
    });
    expect(received).toContainEqual({ type: "threads" });
  });

  it("moves messages back to main", () => {
    const thread = cradle().thread.create({});
    const message = append("away", thread.id);

    cradle().thread.move([message.id], "main");

    expect(texts("main")).toEqual(["away"]);
    expect(cradle().thread.locate(message.id)).toEqual({ threadId: null });
  });

  it("creates a thread from moved messages once per source id", () => {
    const message = append("topic");

    const first = cradle()
      .thread.move([message.id], { new: { title: "Topic" } }, { sourceId: "s" })
      ._unsafeUnwrap();
    const second = cradle()
      .thread.move([message.id], { new: { title: "Topic" } }, { sourceId: "s" })
      ._unsafeUnwrap();

    expect(second).toEqual({ to: first.to, moved: [] });
    expect(cradle().thread.list({ archived: false })).toHaveLength(1);
  });

  it("does not publish a move that changes nothing", () => {
    const message = append("here");
    const { received, unsubscribe } = signals();

    cradle().thread.move([message.id], "main");
    unsubscribe();

    expect(received).toEqual([]);
  });

  it("moves nothing when a message is missing", () => {
    const message = append("here");
    const thread = cradle().thread.create({});
    const missing = "0198f2a0-0000-7000-8000-000000000000";

    expect(
      cradle().thread.move([message.id, missing], thread.id)._unsafeUnwrapErr(),
    ).toEqual({ type: "MESSAGE_NOT_FOUND", data: { ids: [missing] } });
    expect(texts("main")).toEqual(["here"]);
  });

  it("unarchives the target of a move", () => {
    const thread = cradle().thread.create({});
    cradle().thread.update(thread.id, { archived: true });

    cradle().thread.move([append("in").id], thread.id);

    expect(cradle().thread.get(thread.id)?.archivedAt).toBeNull();
  });

  it("finds threads by title", () => {
    cradle().thread.create({ title: "Trip to Kyoto" });
    cradle().thread.create({ title: "Taxes" });

    expect(
      cradle()
        .thread.search("kyoto", 10)
        .map((thread) => thread.title),
    ).toEqual(["Trip to Kyoto"]);
    expect(cradle().thread.search("%", 10)).toEqual([]);
  });

  it("searches the history of one thread", () => {
    const thread = cradle().thread.create({});
    append("apple in main");
    append("apple in thread", thread.id);

    expect(
      cradle()
        .message.search({ text: "apple", thread: thread.id, limit: 10 })
        .map((message) => message.text),
    ).toEqual(["apple in thread"]);
    expect(
      cradle()
        .message.search({ text: "apple", thread: "main", limit: 10 })
        .map((message) => message.text),
    ).toEqual(["apple in main"]);
  });
});
