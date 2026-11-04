import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import type { ToolExecutionApi } from "@earendil-works/pi-durable";
import { ok } from "neverthrow";
import { afterEach, beforeEach, describe, expect, it } from "vite-plus/test";

import { REPLY_REMINDER } from "@/server/agent/agentState";
import {
  createAssistantExtension,
  formatUserInput,
} from "@/server/agent/assistantExtension";
import { useTestDependencies } from "@/server/testUtils";

describe("formatUserInput", () => {
  let timeZone: string | undefined;

  beforeEach(() => {
    timeZone = process.env["TZ"];
  });

  afterEach(() => {
    if (timeZone === undefined) {
      delete process.env["TZ"];
    } else {
      process.env["TZ"] = timeZone;
    }
  });

  it("starts with the local time of the server", () => {
    process.env["TZ"] = "Australia/Sydney";

    const input = formatUserInput(
      {
        id: "01900001-0000-7000-8000-00000000004f",
        author: "user",
        level: "normal",
        text: "Hello",
        threadId: null,
        clientKey: null,
        files: [],
        linkCard: null,
        createdAt: new Date("2026-10-18T03:02:00Z"),
        readAt: null,
      },
      null,
    );

    expect(input).toBe(
      "[2026-10-18 14:02 +11:00] [thread main] [message 01900001-0000-7000-8000-00000000004f]\nHello",
    );
  });

  it("writes a negative offset", () => {
    process.env["TZ"] = "America/New_York";

    const input = formatUserInput(
      {
        id: "01900001-0000-7000-8000-00000000004f",
        author: "user",
        level: "normal",
        text: "Hello",
        threadId: "01900001-0000-7000-8000-000000000051",
        clientKey: null,
        files: [],
        linkCard: null,
        createdAt: new Date("2026-01-05T15:07:00Z"),
        readAt: null,
      },
      { id: "01900001-0000-7000-8000-000000000051", title: "Trip" },
    );

    expect(input).toBe(
      '[2026-01-05 10:07 -05:00] [thread 01900001-0000-7000-8000-000000000051 "Trip"] [message 01900001-0000-7000-8000-00000000004f]\nHello',
    );
  });

  it("lists the files of the message by their path on the machine", () => {
    process.env["TZ"] = "UTC";

    const input = formatUserInput(
      {
        id: "01900001-0000-7000-8000-00000000004f",
        author: "user",
        level: "normal",
        text: "",
        threadId: "01900001-0000-7000-8000-000000000051",
        clientKey: null,
        files: [
          {
            id: "01900001-0000-7000-8000-000000000050",
            name: "photo.png",
            size: 2.5 * 1024 * 1024,
            mediaType: "image/png",
            width: null,
            height: null,
          },
        ],
        linkCard: null,
        createdAt: new Date("2026-01-05T15:07:00Z"),
        readAt: null,
      },
      { id: "01900001-0000-7000-8000-000000000051", title: "" },
    );

    expect(input).toBe(
      "[2026-01-05 15:07 +00:00] [thread 01900001-0000-7000-8000-000000000051 (untitled)] [message 01900001-0000-7000-8000-00000000004f]\n[file] /app/uploads/01900001-0000-7000-8000-000000000050/photo.png (image/png, 2.5 MB)",
    );
  });
});

describe("assistant replies", () => {
  const { getContainer, nukeAppState } = useTestDependencies();

  afterEach(() => {
    nukeAppState();
  });

  function setup() {
    const { message } = getContainer().cradle;
    const extension = createAssistantExtension({
      needsReplyReminder: () => false,
      sendMessage: (reply) => {
        const sent = message.append({
          author: "assistant",
          level: reply.level,
          thread: reply.thread,
          text: reply.text,
          sourceId: reply.sourceId,
        });
        return Promise.resolve(ok({ id: sent.id }));
      },
    });
    const tool = extension.tools?.find((entry) => entry.name === "add_message");
    if (tool === undefined) throw new Error("assistant extension incomplete");
    const replies = () => message.list({ limit: 10 }).messages;
    return { extension, tool, replies };
  }

  function api(sessionId: string, taskId = 7) {
    return {
      taskId,
      conversationId: 0,
      snapshot: () => Promise.resolve({ sessionId }),
    } as unknown as ToolExecutionApi;
  }

  it("requires an explicit level", () => {
    const { tool } = setup();

    const parameters = tool.parameters as unknown as { required?: string[] };
    expect(parameters.required).toContain("level");
    expect(parameters.required).toContain("thread");
  });

  it.each(["normal", "attention"] as const)(
    "stores and deduplicates a %s message",
    async (level) => {
      const { tool, replies } = setup();

      await tool.execute(
        { level, thread: "main", text: "Hi" },
        api(`session-${level}`),
        BACKGROUND_CONTEXT,
      );
      await tool.execute(
        { level, thread: "main", text: "Hi again" },
        api(`session-${level}`),
        BACKGROUND_CONTEXT,
      );

      expect(replies()).toEqual([
        expect.objectContaining({ level, threadId: null, text: "Hi" }),
      ]);
      expect(tool.replay).toBe("safe");
    },
  );

  it("stores replies of a new agent database with the same task ids", async () => {
    const { tool, replies } = setup();

    await tool.execute(
      { level: "normal", thread: "main", text: "Old" },
      api("old"),
      BACKGROUND_CONTEXT,
    );
    await tool.execute(
      { level: "attention", thread: "main", text: "New" },
      api("new"),
      BACKGROUND_CONTEXT,
    );

    expect(replies()).toEqual([
      expect.objectContaining({ level: "attention", text: "New" }),
      expect.objectContaining({ level: "normal", text: "Old" }),
    ]);
  });

  it("reminds the agent of a message without a reply only when asked", () => {
    let remind = true;
    const extension = createAssistantExtension({
      needsReplyReminder: () => remind,
      sendMessage: () => Promise.resolve(ok({ id: "x" })),
    });
    const onYield = (
      extension.hooks?.[0] as
        | { handlers: { onYield: () => unknown } }
        | undefined
    )?.handlers.onYield;

    expect(onYield?.()).toEqual({ continue: REPLY_REMINDER });
    remind = false;
    expect(onYield?.()).toBeUndefined();
  });
});
