import { existsSync } from "node:fs";

import { sql } from "drizzle-orm";
import { afterEach, describe, expect, it } from "vite-plus/test";

import { useTestDependencies } from "@/server/testUtils";

async function* chunks(text: string) {
  await Promise.resolve();
  yield new TextEncoder().encode(text);
}

describe("MessageService", () => {
  const { getContainer, nukeAppState } = useTestDependencies();

  afterEach(() => {
    nukeAppState();
  });

  function service() {
    return getContainer().cradle.message;
  }

  it("appends a message", () => {
    const message = service().append({
      author: "user",
      level: "normal",
      text: "Hello",
    });

    expect(message).toMatchObject({
      author: "user",
      level: "normal",
      text: "Hello",
    });
    expect(message.id).toMatch(/^[0-9a-f-]{36}$/);
    expect(message.createdAt).toBeInstanceOf(Date);
    expect(service().list({ limit: 50 }).messages).toEqual([message]);
  });

  it("uses normal for rows created before attention levels existed", () => {
    getContainer().cradle.database.run(
      sql`INSERT INTO message (id, author, text, created_at) VALUES ('historical', 'user', 'Hello', 0)`,
    );

    expect(service().list({ limit: 10 }).messages[0]).toMatchObject({
      id: "historical",
      level: "normal",
    });
  });

  it.each([
    ["author", "system", "normal"],
    ["level", "user", "urgent"],
  ])("rejects an unknown %s in the database", (_, author, level) => {
    let failure: unknown;
    try {
      getContainer().cradle.database.run(
        sql`INSERT INTO message (id, author, level, text, created_at) VALUES ('x', ${author}, ${level}, 'Hello', 0)`,
      );
    } catch (error) {
      failure = error;
    }

    expect(failure).toBeInstanceOf(Error);
    expect(String((failure as Error).cause)).toMatch(/CHECK constraint failed/);
  });

  it("stores both message levels", () => {
    const normal = service().append({
      author: "assistant",
      level: "normal",
      text: "Later",
    });
    const attention = service().append({
      author: "assistant",
      level: "attention",
      text: "Now",
    });

    expect([normal.level, attention.level]).toEqual(["normal", "attention"]);
  });

  it("stores a message with a source only once", () => {
    const first = service().append({
      author: "assistant",
      level: "normal",
      text: "Hi",
      sourceId: "tool:1",
    });
    const again = service().append({
      author: "assistant",
      level: "normal",
      text: "Hi again",
      sourceId: "tool:1",
    });

    expect(again).toEqual(first);
    expect(service().list({ limit: 50 }).messages).toEqual([first]);
  });

  it("returns an empty page when there are no messages", () => {
    expect(service().list({ limit: 50 })).toEqual({
      messages: [],
      hasMore: false,
    });
  });

  it("lists messages newest first", () => {
    const first = service().append({
      author: "user",
      level: "normal",
      text: "first",
    });
    const second = service().append({
      author: "assistant",
      level: "normal",
      text: "second",
    });

    expect(service().list({ limit: 50 }).messages).toEqual([second, first]);
  });

  it("pages through all messages without gaps or duplicates", () => {
    const appended = Array.from({ length: 5 }, (_, index) =>
      service().append({
        author: "user",
        level: "normal",
        text: String(index),
      }),
    );

    const first = service().list({ limit: 2 });
    const second = service().list({
      limit: 2,
      before: first.messages.at(-1)?.id,
    });
    const third = service().list({
      limit: 2,
      before: second.messages.at(-1)?.id,
    });

    expect([first.hasMore, second.hasMore, third.hasMore]).toEqual([
      true,
      true,
      false,
    ]);
    expect(
      [...first.messages, ...second.messages, ...third.messages].map(
        (message) => message.id,
      ),
    ).toEqual(appended.map((message) => message.id).reverse());
  });

  it("reports no more messages when the last page is full", () => {
    Array.from({ length: 4 }, (_, index) =>
      service().append({
        author: "user",
        level: "normal",
        text: String(index),
      }),
    );

    const first = service().list({ limit: 2 });
    const second = service().list({
      limit: 2,
      before: first.messages.at(-1)?.id,
    });

    expect([first.hasMore, second.hasMore]).toEqual([true, false]);
    expect(second.messages).toHaveLength(2);
  });

  it("keeps the order of messages appended in the same millisecond", () => {
    const appended = Array.from({ length: 50 }, (_, index) =>
      service().append({
        author: "user",
        level: "normal",
        text: String(index),
      }),
    );

    expect(
      service()
        .list({ limit: 100 })
        .messages.map((message) => message.text),
    ).toEqual(appended.map((message) => message.text).reverse());
  });

  it("publishes a new message but not a deduplicated one", () => {
    const events: unknown[] = [];
    const unsubscribe = getContainer().cradle.chatEvents.subscribe(
      "chat",
      (event) => events.push(event),
    );

    try {
      const message = service().append({
        author: "assistant",
        level: "normal",
        text: "Hi",
        sourceId: "source",
      });
      service().append({
        author: "assistant",
        level: "normal",
        text: "Hi",
        sourceId: "source",
      });

      expect(message.clientKey).toBeNull();
      expect(events).toEqual([{ type: "messageAdded" }, { type: "threads" }]);
    } finally {
      unsubscribe();
    }
  });

  it("lists the messages after an id, oldest first", () => {
    const first = service().append({
      author: "user",
      level: "normal",
      text: "first",
    });
    const second = service().append({
      author: "user",
      level: "normal",
      text: "second",
    });
    const third = service().append({
      author: "user",
      level: "normal",
      text: "third",
    });

    expect(service().listAfter(first.id, 10)).toEqual([second, third]);
    expect(service().listAfter(undefined, 10)).toEqual([first, second, third]);
    expect(service().listAfter(undefined, 2)).toEqual([first, second]);
    expect(service().listAfter(third.id, 10)).toEqual([]);
  });

  it("returns the client key of a user message", () => {
    const clientKey = "0d3b4c8e-6f1a-4b2c-9d7e-123456789abc";

    const message = service().append({
      author: "user",
      level: "normal",
      text: "Hi",
      clientKey,
    });
    const again = service().append({
      author: "user",
      level: "normal",
      text: "Hi",
      clientKey,
    });

    expect(message.clientKey).toBe(clientKey);
    expect(again).toEqual(message);
    expect(service().list({ limit: 10 }).messages).toEqual([message]);
  });

  async function stage(...names: string[]) {
    const staged = await getContainer().cradle.upload.stage(
      names.map((name) => ({ name, chunks: chunks(name) })),
    );
    return staged._unsafeUnwrap();
  }

  it("stores files with a message and lists them in order", async () => {
    const files = await stage("b.txt", "a.txt");

    const message = service().append({
      author: "user",
      level: "normal",
      text: "",
      files,
    });
    const other = service().append({
      author: "user",
      level: "normal",
      text: "No files",
    });

    expect(message.files).toEqual(
      files.map(({ id, name, size, mediaType, width, height }) => ({
        id,
        name,
        size,
        mediaType,
        width,
        height,
      })),
    );
    expect(message.files.map((file) => file.name)).toEqual(["b.txt", "a.txt"]);
    expect(service().list({ limit: 10 }).messages).toEqual([other, message]);
    expect(service().listAfter(undefined, 10)).toEqual([message, other]);
    expect(service().findAttachment(files[0]?.id ?? "")).toMatchObject({
      messageId: message.id,
      name: "b.txt",
    });
  });

  it("removes the new files when the client key already exists", async () => {
    const clientKey = "0d3b4c8e-6f1a-4b2c-9d7e-123456789abc";
    const { upload } = getContainer().cradle;
    const first = service().append({
      author: "user",
      level: "normal",
      text: "Hi",
      clientKey,
      files: await stage("first.txt"),
    });
    const duplicate = await stage("again.txt");
    const [duplicateFile] = duplicate;
    if (duplicateFile === undefined) throw new Error("not staged");

    const again = service().append({
      author: "user",
      level: "normal",
      text: "Hi",
      clientKey,
      files: duplicate,
    });

    expect(again).toEqual(first);
    await expect
      .poll(() => existsSync(upload.filePath(duplicateFile)))
      .toBe(false);
  });

  it("marks only unread user messages as read and reports them", () => {
    const { chatEvents } = getContainer().cradle;
    const user = service().append({
      author: "user",
      level: "normal",
      text: "a",
    });
    const already = service().append({
      author: "user",
      level: "normal",
      text: "b",
    });
    const assistant = service().append({
      author: "assistant",
      level: "normal",
      text: "c",
    });
    const earlier = new Date(1000);
    service().markRead([already.id], earlier);
    const events: unknown[] = [];
    const unsubscribe = chatEvents.subscribe("chat", (event) => {
      events.push(event);
    });

    try {
      const readAt = new Date(2000);
      service().markRead([user.id, already.id, assistant.id], readAt);
      service().markRead([user.id], new Date(3000));

      const byId = new Map(
        service()
          .list({ limit: 10 })
          .messages.map((message) => [message.id, message.readAt]),
      );
      expect(byId.get(user.id)).toEqual(readAt);
      expect(byId.get(already.id)).toEqual(earlier);
      expect(byId.get(assistant.id)).toBeNull();
      expect(events).toEqual([
        { type: "read", messages: [{ id: user.id, readAt }] },
      ]);
      expect(service().recentlyRead(1)).toEqual([
        { id: already.id, readAt: earlier },
      ]);
      expect(service().recentlyRead(5)).toEqual([
        { id: already.id, readAt: earlier },
        { id: user.id, readAt },
      ]);
    } finally {
      unsubscribe();
    }
  });

  it("finds a message by its source", () => {
    const message = service().append({
      author: "assistant",
      level: "normal",
      text: "Hi",
      sourceId: "tool:9",
    });

    expect(service().findBySourceId("tool:9")).toEqual(message);
    expect(service().findBySourceId("tool:10")).toBeUndefined();
  });

  describe("search", () => {
    function setCreatedAt(id: string, date: Date) {
      getContainer().cradle.database.run(
        sql`UPDATE message SET created_at = ${date.getTime()} WHERE id = ${id}`,
      );
    }

    it("finds user and assistant messages by any word", () => {
      const question = service().append({
        author: "user",
        level: "normal",
        text: "When is the dentist?",
      });
      const answer = service().append({
        author: "assistant",
        level: "normal",
        text: "Your appointment is on Tuesday",
      });
      service().append({ author: "user", level: "normal", text: "Thanks" });

      expect(
        service()
          .search({ text: "dentist appointment", limit: 10 })
          .map((message) => message.id)
          .sort(),
      ).toEqual([question.id, answer.id].sort());
      expect(
        service()
          .search({ text: "is", limit: 10 })
          .map((message) => message.id)
          .sort(),
      ).toEqual([question.id, answer.id].sort());
    });

    it("filters by date", () => {
      const old = service().append({
        author: "user",
        level: "normal",
        text: "old dentist",
      });
      const recent = service().append({
        author: "user",
        level: "normal",
        text: "recent dentist",
      });
      setCreatedAt(old.id, new Date(2026, 0, 1, 12));
      setCreatedAt(recent.id, new Date(2026, 5, 1, 12));

      expect(
        service()
          .search({ text: "dentist", after: new Date(2026, 2, 1), limit: 10 })
          .map((message) => message.id),
      ).toEqual([recent.id]);
      expect(
        service()
          .search({ text: "dentist", before: new Date(2026, 2, 1), limit: 10 })
          .map((message) => message.id),
      ).toEqual([old.id]);
    });

    it("applies the dates to short words", () => {
      const old = service().append({
        author: "user",
        level: "normal",
        text: "ok then",
      });
      const recent = service().append({
        author: "user",
        level: "normal",
        text: "ok sure",
      });
      setCreatedAt(old.id, new Date(2026, 0, 1, 12));
      setCreatedAt(recent.id, new Date(2026, 5, 1, 12));

      expect(
        service()
          .search({ text: "ok", after: new Date(2026, 2, 1), limit: 10 })
          .map((message) => message.id),
      ).toEqual([recent.id]);
    });

    it("puts the newer of two equal matches first", () => {
      const older = service().append({
        author: "user",
        level: "normal",
        text: "dentist",
      });
      const newer = service().append({
        author: "user",
        level: "normal",
        text: "dentist",
      });

      expect(
        service()
          .search({ text: "dentist", limit: 10 })
          .map((message) => message.id),
      ).toEqual([newer.id, older.id]);
    });

    it("limits the results", () => {
      for (let index = 0; index < 4; index++) {
        service().append({
          author: "user",
          level: "normal",
          text: `note ${String(index)}`,
        });
      }

      expect(service().search({ text: "note", limit: 2 })).toHaveLength(2);
    });
  });
});
