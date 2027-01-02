import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import type { ToolExecutionApi } from "@earendil-works/pi-durable";
import { ok } from "neverthrow";
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vite-plus/test";

import {
  MESSAGE_EDIT_WINDOW_MS,
  type MessageDto,
  QUOTE_EXCERPT_MAX_LENGTH,
  quoteExcerpt,
} from "@/definitions/message.defn";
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
        replyTo: null,
        createdAt: new Date("2026-10-18T03:02:00Z"),
        readAt: null,
        editedAt: null,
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
        replyTo: null,
        createdAt: new Date("2026-01-05T15:07:00Z"),
        readAt: null,
        editedAt: null,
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
        replyTo: null,
        createdAt: new Date("2026-01-05T15:07:00Z"),
        readAt: null,
        editedAt: null,
      },
      { id: "01900001-0000-7000-8000-000000000051", title: "" },
    );

    expect(input).toBe(
      "[2026-01-05 15:07 +00:00] [thread 01900001-0000-7000-8000-000000000051 (untitled)] [message 01900001-0000-7000-8000-00000000004f]\n[file] /app/uploads/01900001-0000-7000-8000-000000000050/photo.png (image/png, 2.5 MB)",
    );
  });
});

describe("formatUserInput replies", () => {
  const base: Omit<MessageDto, "replyTo"> = {
    id: "01900001-0000-7000-8000-00000000004f",
    author: "user",
    level: "normal",
    text: "Yes",
    threadId: null,
    clientKey: null,
    files: [],
    linkCard: null,
    createdAt: new Date("2026-01-05T15:07:00Z"),
    readAt: null,
    editedAt: null,
  };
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

  it("adds the reply tag and a one-line quote of the original", () => {
    process.env["TZ"] = "UTC";

    const input = formatUserInput(
      {
        ...base,
        replyTo: {
          id: "01900001-0000-7000-8000-000000000040",
          author: "assistant",
          excerpt: "Dinner at 7?",
          threadId: null,
          file: null,
        },
      },
      null,
    );

    expect(input).toBe(
      "[2026-01-05 15:07 +00:00] [thread main] [message 01900001-0000-7000-8000-00000000004f] [reply to 01900001-0000-7000-8000-000000000040]\n> Dinner at 7?\nYes",
    );
  });

  it("quotes the first file of an original without text", () => {
    process.env["TZ"] = "UTC";

    const input = formatUserInput(
      {
        ...base,
        replyTo: {
          id: "01900001-0000-7000-8000-000000000040",
          author: "user",
          excerpt: "",
          threadId: null,
          file: {
            id: "01900001-0000-7000-8000-000000000041",
            name: "photo.png",
            size: 10,
            mediaType: "image/png",
            width: null,
            height: null,
          },
        },
      },
      null,
    );

    expect(input.split("\n")[1]).toBe("> [file] photo.png");
  });
});

describe("quoteExcerpt", () => {
  it("joins lines and cuts the text at the limit", () => {
    expect(quoteExcerpt("  one\n\n two\tthree ")).toBe("one two three");
    const long = quoteExcerpt("a".repeat(150) + " " + "b".repeat(100));
    expect(Array.from(long)).toHaveLength(QUOTE_EXCERPT_MAX_LENGTH);
    expect(long.endsWith("b…")).toBe(true);
  });

  it("counts emoji as one character", () => {
    expect(quoteExcerpt("😀".repeat(3), 2)).toBe("😀…");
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
        return Promise.resolve(ok({ id: sent.id, closes: ["m1"] }));
      },
      editMessage: (edit) =>
        message.editAssistantText({ id: edit.messageId, text: edit.text }),
    });
    const tool = extension.tools?.find((entry) => entry.name === "add_message");
    const edit = extension.tools?.find(
      (entry) => entry.name === "edit_message",
    );
    if (tool === undefined || edit === undefined) {
      throw new Error("assistant extension incomplete");
    }
    const replies = () => message.list({ limit: 10 }).messages;
    return { extension, tool, edit, replies };
  }

  function outputText(result: unknown): string {
    const { output } = result as { output: { type: string; text: string }[] };
    return output.map((part) => part.text).join("");
  }

  function api(sessionId: string, taskId = 7) {
    return {
      taskId,
      conversationId: 0,
      snapshot: () => Promise.resolve({ sessionId }),
    } as unknown as ToolExecutionApi;
  }

  it("requires an explicit level, thread and status", () => {
    const { tool } = setup();

    const parameters = tool.parameters as unknown as { required?: string[] };
    expect(parameters.required).toContain("level");
    expect(parameters.required).toContain("thread");
    expect(parameters.required).toContain("status");
  });

  it.each(["normal", "attention"] as const)(
    "stores and deduplicates a %s message",
    async (level) => {
      const { tool, replies } = setup();

      const result = await tool.execute(
        { level, thread: "main", status: "done", text: "Hi" },
        api(`session-${level}`),
        BACKGROUND_CONTEXT,
      );
      await tool.execute(
        { level, thread: "main", status: "done", text: "Hi again" },
        api(`session-${level}`),
        BACKGROUND_CONTEXT,
      );

      expect(replies()).toEqual([
        expect.objectContaining({ level, threadId: null, text: "Hi" }),
      ]);
      expect(result).toMatchObject({
        details: {
          messageId: replies()[0]?.id,
          status: "done",
          closes: ["m1"],
        },
      });
      expect(tool.replay).toBe("safe");
    },
  );

  it("stores replies of a new agent database with the same task ids", async () => {
    const { tool, replies } = setup();

    await tool.execute(
      { level: "normal", thread: "main", status: "done", text: "Old" },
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
      sendMessage: () => Promise.resolve(ok({ id: "x", closes: [] })),
      editMessage: () => ok({ changed: false }),
    });
    const onYield = (
      extension.hooks?.[0] as
        | { handlers: { onYield: () => unknown } }
        | undefined
    )?.handlers.onYield;

    expect(onYield?.()).toEqual({ kind: "continue", continue: REPLY_REMINDER });
    remind = false;
    expect(onYield?.()).toBeUndefined();
  });

  describe("edit_message", () => {
    beforeEach(() => {
      vi.useFakeTimers({ toFake: ["Date"], now: Date.now() });
    });

    afterEach(() => {
      vi.useRealTimers();
    });

    function sent(text: string) {
      return getContainer().cradle.message.append({
        author: "assistant",
        level: "normal",
        text,
        sourceId: `s:${text}`,
      });
    }

    it("edits a message and is safe to replay after the window", async () => {
      const { edit, replies } = setup();
      const message = sent("Teh answer");
      const args = { messageId: message.id.toUpperCase(), text: "The answer" };

      const first = await edit.execute(args, api("s"), BACKGROUND_CONTEXT);
      vi.advanceTimersByTime(MESSAGE_EDIT_WINDOW_MS + 1);
      const replay = await edit.execute(args, api("s"), BACKGROUND_CONTEXT);

      expect(edit.replay).toBe("safe");
      expect(outputText(first)).toBe(`Message ${message.id} edited.`);
      expect(outputText(replay)).toContain("already has this text");
      expect(replay).not.toHaveProperty("isError");
      expect(replies().map((reply) => reply.text)).toEqual(["The answer"]);
      expect(replies()[0]?.editedAt).toBeInstanceOf(Date);
    });

    it("says why an edit fails", async () => {
      const { edit } = setup();
      const late = sent("Old");
      vi.advanceTimersByTime(MESSAGE_EDIT_WINDOW_MS + 1);
      const user = getContainer().cradle.message.append({
        author: "user",
        level: "normal",
        text: "Mine",
      });

      const results = await Promise.all(
        [late.id, user.id, "0198c3f1-0000-7000-8000-000000000000"].map((id) =>
          edit.execute(
            { messageId: id, text: "New" },
            api("s"),
            BACKGROUND_CONTEXT,
          ),
        ),
      );

      expect(
        results.map((result) => (result as { isError?: boolean }).isError),
      ).toEqual([true, true, true]);
      expect(outputText(results[0])).toContain("more than 5 minutes ago");
      expect(outputText(results[1])).toContain("is from the user");
      expect(outputText(results[2])).toContain("No message has the ID");
    });
  });
});
