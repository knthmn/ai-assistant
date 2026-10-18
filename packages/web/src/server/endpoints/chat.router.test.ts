import { call } from "@orpc/server";
import { afterEach, describe, expect, it } from "vite-plus/test";

import { chatRouter } from "@/server/endpoints/chat.router";
import { useTestDependencies } from "@/server/testUtils";

describe("chatRouter", () => {
  const { getContainer, nukeAppState, agentSubmissions } =
    useTestDependencies();

  afterEach(() => {
    nukeAppState();
    agentSubmissions.length = 0;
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

  it("submits a sent message to the agent", async () => {
    const message = await call(chatRouter.send, { text: "Hello" }, context());

    await expect
      .poll(() => agentSubmissions)
      .toMatchObject([
        { type: "input", requestId: message.id, whenBusy: "steer" },
      ]);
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

describe("chatRouter with a failing agent", () => {
  const { getContainer, nukeAppState } = useTestDependencies({
    agent: () => ({
      start: () => Promise.resolve(),
      submit: () => Promise.reject(new Error("agent down")),
      close: () => Promise.resolve(),
    }),
  });

  afterEach(() => {
    nukeAppState();
  });

  it("still returns and stores the sent message", async () => {
    const context = {
      context: { headers: new Headers(), cradle: getContainer().cradle },
    };

    const message = await call(chatRouter.send, { text: "Hello" }, context);

    expect(message).toMatchObject({ author: "user", text: "Hello" });
    expect(getContainer().cradle.message.list({ limit: 10 }).messages).toEqual([
      message,
    ]);
  });
});
