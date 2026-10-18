import { sql } from "drizzle-orm";
import { afterEach, describe, expect, it } from "vite-plus/test";

import { useTestDependencies } from "@/server/testUtils";

describe("MessageService", () => {
  const { getContainer, nukeAppState } = useTestDependencies();

  afterEach(() => {
    nukeAppState();
  });

  function service() {
    return getContainer().cradle.message;
  }

  it("appends a message", () => {
    const message = service().append({ author: "user", text: "Hello" });

    expect(message).toMatchObject({ author: "user", text: "Hello" });
    expect(message.id).toMatch(/^[0-9a-f-]{36}$/);
    expect(message.createdAt).toBeInstanceOf(Date);
    expect(service().list({ limit: 50 }).messages).toEqual([message]);
  });

  it("rejects an unknown author in the database", () => {
    let failure: unknown;
    try {
      getContainer().cradle.database.run(
        sql`INSERT INTO message (id, author, text, created_at) VALUES ('x', 'system', 'Hello', 0)`,
      );
    } catch (error) {
      failure = error;
    }

    expect(failure).toBeInstanceOf(Error);
    expect(String((failure as Error).cause)).toMatch(/CHECK constraint failed/);
  });

  it("stores a message with a source only once", () => {
    const first = service().append({
      author: "assistant",
      text: "Hi",
      sourceId: "tool:1",
    });
    const again = service().append({
      author: "assistant",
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
    const first = service().append({ author: "user", text: "first" });
    const second = service().append({ author: "assistant", text: "second" });

    expect(service().list({ limit: 50 }).messages).toEqual([second, first]);
  });

  it("pages through all messages without gaps or duplicates", () => {
    const appended = Array.from({ length: 5 }, (_, index) =>
      service().append({ author: "user", text: String(index) }),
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
      service().append({ author: "user", text: String(index) }),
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
      service().append({ author: "user", text: String(index) }),
    );

    expect(
      service()
        .list({ limit: 100 })
        .messages.map((message) => message.text),
    ).toEqual(appended.map((message) => message.text).reverse());
  });
});
