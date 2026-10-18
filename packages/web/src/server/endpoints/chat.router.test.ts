import { call } from "@orpc/server";
import { afterEach, describe, expect, it } from "vite-plus/test";

import { chatRouter } from "@/server/endpoints/chat.router";
import { useTestDependencies } from "@/server/testUtils";

describe("chatRouter", () => {
  const { getContainer, nukeAppState } = useTestDependencies();

  afterEach(() => {
    nukeAppState();
  });

  function context() {
    return {
      context: { headers: new Headers(), cradle: getContainer().cradle },
    };
  }

  it("stores a sent message as a trimmed user message", async () => {
    const message = await call(
      chatRouter.send,
      { text: "  Hello  " },
      context(),
    );

    expect(message).toMatchObject({ author: "user", text: "Hello" });
  });

  it("ignores an author in the send input", async () => {
    const input = { text: "Hello", author: "assistant" };

    const message = await call(chatRouter.send, input, context());

    expect(message.author).toBe("user");
  });

  it.each(["", "   ", "x".repeat(20_001)])(
    "rejects the text %#",
    async (text) => {
      await expect(
        call(chatRouter.send, { text }, context()),
      ).rejects.toMatchObject({ code: "BAD_REQUEST" });
    },
  );

  it("lists the sent message with only the DTO keys", async () => {
    const message = await call(chatRouter.send, { text: "Hello" }, context());

    const page = await call(chatRouter.list, {}, context());

    expect(page).toEqual({ messages: [message], hasMore: false });
    expect(Object.keys(page.messages[0] ?? {}).sort()).toEqual([
      "author",
      "createdAt",
      "id",
      "text",
    ]);
  });

  it("returns 50 messages by default", async () => {
    for (let index = 0; index < 51; index++) {
      getContainer().cradle.message.append({
        author: "user",
        text: String(index),
      });
    }

    const page = await call(chatRouter.list, {}, context());

    expect(page.messages).toHaveLength(50);
    expect(page.hasMore).toBe(true);
  });

  it("accepts an uppercase cursor", async () => {
    const first = await call(chatRouter.send, { text: "first" }, context());
    const second = await call(chatRouter.send, { text: "second" }, context());

    const page = await call(
      chatRouter.list,
      { before: second.id.toUpperCase() },
      context(),
    );

    expect(page.messages).toEqual([first]);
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
