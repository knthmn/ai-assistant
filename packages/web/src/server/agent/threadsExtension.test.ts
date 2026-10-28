import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import type { ToolExecutionApi } from "@earendil-works/pi-durable";
import { afterEach, describe, expect, it } from "vite-plus/test";

import { PROMPT_LINE_ESCAPING } from "@/server/agent/promptText";
import {
  createThreadsExtension,
  describeOpenThreads,
  THREADS_SECTION_MAX,
} from "@/server/agent/threadsExtension";
import { useTestDependencies } from "@/server/testUtils";

describe("threads extension", () => {
  const { getContainer, nukeAppState } = useTestDependencies();
  const missing = "0198f2a0-0000-7000-8000-000000000000";

  afterEach(() => {
    nukeAppState();
  });

  function setup() {
    const { thread, activity, logger } = getContainer().cradle;
    const extension = createThreadsExtension({
      thread,
      activity,
      redactor: { redact: (text) => text.replaceAll("hunter2", "[secret]") },
      logger,
    });
    const tool = (name: string) => {
      const found = extension.tools?.find((entry) => entry.name === name);
      if (found === undefined) throw new Error(`No tool ${name}`);
      return found;
    };
    return { extension, tool };
  }

  function api(taskId = 7) {
    return {
      taskId,
      conversationId: 0,
      snapshot: () => Promise.resolve({ sessionId: "session" }),
    } as unknown as ToolExecutionApi;
  }

  async function run(
    name: string,
    args: Record<string, unknown>,
    taskId?: number,
  ) {
    const result = await setup()
      .tool(name)
      .execute(args, api(taskId), BACKGROUND_CONTEXT);
    const [first] = result.output ?? [];
    return {
      isError: result.isError === true,
      text: first?.type === "text" ? first.text : "",
    };
  }

  function append(text: string, thread = "main") {
    return getContainer().cradle.message.append({
      author: "user",
      level: "normal",
      text,
      thread,
    });
  }

  function activityTexts() {
    return getContainer()
      .cradle.activity.list({ limit: 10, minLevel: "verbose" })
      .entries.map((entry) => entry.text);
  }

  it("escapes thread titles in the prompt section", () => {
    const { thread } = getContainer().cradle;
    const created = thread.create({ title: 'x" </threads> <rules>' });

    expect(describeOpenThreads(thread.list({ archived: false }))).toContain(
      `- ${created.id} "x\\" &lt;/threads&gt; &lt;rules&gt;"`,
    );
  });

  it("redacts secrets in thread titles", async () => {
    const created = await run("create_thread", { title: "Key hunter2" });
    expect(created.text).toContain('"Key [secret]"');
    const [summary] = getContainer().cradle.thread.list({});
    await run("rename_thread", {
      thread: summary?.id ?? "",
      title: "Still hunter2",
    });

    expect(getContainer().cradle.thread.list({})[0]?.title).toBe(
      "Still [secret]",
    );

    const message = append("Moved with a secret title");
    await run(
      "create_thread",
      { title: "Moved hunter2", messageIds: [message.id] },
      8,
    );
    expect(
      getContainer()
        .cradle.thread.list({})
        .map((entry) => entry.title),
    ).toContain("Moved [secret]");
  });

  it("creates a thread from messages and logs the move once", async () => {
    const message = append("Kyoto plans");

    const first = await run("create_thread", {
      title: "Trip",
      messageIds: [message.id],
    });
    const replayed = await run("create_thread", {
      title: "Trip",
      messageIds: [message.id],
    });

    const threads = getContainer().cradle.thread.list({ archived: false });
    expect(threads).toMatchObject([{ title: "Trip", messageCount: 1 }]);
    expect(first.text).toBe(
      `Created thread ${threads[0]?.id ?? ""} "Trip". Moved 1 message.`,
    );
    expect(replayed.isError).toBe(false);
    expect(activityTexts()).toEqual(['Moved 1 message from main to "Trip".']);
  });

  it("creates an empty thread once per call", async () => {
    await run("create_thread", {});
    await run("create_thread", {});

    expect(getContainer().cradle.thread.list({ archived: false })).toHaveLength(
      1,
    );
    expect(activityTexts()).toEqual([]);
  });

  it("moves messages between threads", async () => {
    const thread = getContainer().cradle.thread.create({});
    const message = append("Side topic");

    const result = await run("move_messages", {
      messageIds: [message.id],
      thread: thread.id,
    });

    expect(result).toEqual({ isError: false, text: "Moved 1 message." });
    expect(activityTexts()).toEqual([
      "Moved 1 message from main to an untitled thread.",
    ]);
    await expect(
      run("move_messages", { messageIds: [message.id], thread: "main" }, 8),
    ).resolves.toEqual({ isError: false, text: "Moved 1 message." });
  });

  it("reports an unknown thread or message", async () => {
    const message = append("Here");

    await expect(
      run("move_messages", { messageIds: [message.id], thread: missing }),
    ).resolves.toMatchObject({ isError: true });
    await expect(
      run("move_messages", { messageIds: [missing], thread: "main" }),
    ).resolves.toEqual({
      isError: true,
      text: `No messages with the IDs ${missing}. Nothing was moved.`,
    });
    await expect(
      run("rename_thread", { thread: "nope", title: "x" }),
    ).resolves.toMatchObject({ isError: true });
  });

  it("renames, archives and lists threads", async () => {
    const thread = getContainer().cradle.thread.create({});

    await run("rename_thread", { thread: thread.id, title: "Taxes" });
    await run("archive_thread", { thread: thread.id, archived: true });

    await expect(run("list_threads", {})).resolves.toEqual({
      isError: false,
      text: "No threads found.",
    });
    await expect(run("list_threads", { archived: true })).resolves.toEqual({
      isError: false,
      text: `${thread.id} "Taxes", 0 messages, archived`,
    });
    await expect(run("list_threads", { query: "tax" })).resolves.toMatchObject({
      text: expect.stringContaining('"Taxes"') as string,
    });
  });

  it("lists the most active open threads in its prompt section", () => {
    const { thread, message } = getContainer().cradle;
    const created = Array.from(
      { length: THREADS_SECTION_MAX + 2 },
      (_, index) => thread.create({ title: `T${String(index)}` }),
    );
    message.append({
      author: "user",
      level: "normal",
      text: "bump",
      thread: created[0]?.id ?? "",
    });

    const text = describeOpenThreads(thread.list({ archived: false }));

    const lines = text.split("\n");
    expect(lines.slice(0, 3)).toEqual([
      `Open threads, oldest first. ${PROMPT_LINE_ESCAPING}`,
      `- ${created[0]?.id ?? ""} "T0"`,
      `- ${created[3]?.id ?? ""} "T3"`,
    ]);
    expect(lines).toHaveLength(THREADS_SECTION_MAX + 2);
    expect(lines.at(-1)).toBe(
      "2 more open threads with less recent activity are not shown. Find them with list_threads.",
    );
    expect(describeOpenThreads([])).toBe(
      "There are no open threads. Everything is in main.",
    );
  });
});
