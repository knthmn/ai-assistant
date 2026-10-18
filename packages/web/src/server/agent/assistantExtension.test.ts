import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import { fauxAssistantMessage, fauxText } from "@earendil-works/pi-ai";
import type {
  GenerationHooks,
  HookApi,
  ToolExecutionApi,
} from "@earendil-works/pi-durable";
import { afterEach, beforeEach, describe, expect, it } from "vite-plus/test";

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

    const input = formatUserInput({
      id: "01900001-0000-7000-8000-00000000004f",
      author: "user",
      text: "Hello",
      clientKey: null,
      createdAt: new Date("2026-10-18T03:02:00Z"),
    });

    expect(input).toBe("[2026-10-18 14:02 +11:00]\nHello");
  });

  it("writes a negative offset", () => {
    process.env["TZ"] = "America/New_York";

    const input = formatUserInput({
      id: "01900001-0000-7000-8000-00000000004f",
      author: "user",
      text: "Hello",
      clientKey: null,
      createdAt: new Date("2026-01-05T15:07:00Z"),
    });

    expect(input).toBe("[2026-01-05 10:07 -05:00]\nHello");
  });
});

describe("assistant replies", () => {
  const { getContainer, nukeAppState } = useTestDependencies();

  afterEach(() => {
    nukeAppState();
  });

  function setup() {
    const { message, logger } = getContainer().cradle;
    const extension = createAssistantExtension({
      sendMessage: (reply) => {
        message.append({ author: "assistant", ...reply });
      },
      logger,
    });
    const tool = extension.tools?.find((entry) => entry.name === "add_message");
    const handlers: Partial<Pick<GenerationHooks, "onYield">> | undefined =
      extension.hooks?.[0]?.handlers;
    const onYield = handlers?.onYield;
    if (tool === undefined || onYield === undefined) {
      throw new Error("assistant extension incomplete");
    }
    const replies = () =>
      message.list({ limit: 10 }).messages.map((entry) => entry.text);
    return { tool, onYield, replies };
  }

  function api(sessionId: string) {
    return {
      taskId: 7,
      conversationId: 0,
      snapshot: () => Promise.resolve({ sessionId }),
    } as unknown as ToolExecutionApi & HookApi;
  }

  it("stores a replayed add_message call only once", async () => {
    const { tool, replies } = setup();

    await tool.execute({ text: "Hi" }, api("session"), BACKGROUND_CONTEXT);
    await tool.execute({ text: "Hi" }, api("session"), BACKGROUND_CONTEXT);

    expect(replies()).toEqual(["Hi"]);
    expect(tool.replay).toBe("safe");
  });

  it("stores a replayed plain text answer only once", async () => {
    const { onYield, replies } = setup();
    const answer = fauxAssistantMessage(fauxText("Hi"));

    await onYield(answer, api("session"), BACKGROUND_CONTEXT);
    await onYield(answer, api("session"), BACKGROUND_CONTEXT);

    expect(replies()).toEqual(["Hi"]);
  });

  it("stores replies of a new agent database with the same task ids", async () => {
    const { tool, replies } = setup();

    await tool.execute({ text: "Old" }, api("old"), BACKGROUND_CONTEXT);
    await tool.execute({ text: "New" }, api("new"), BACKGROUND_CONTEXT);

    expect(replies()).toEqual(["New", "Old"]);
  });
});
