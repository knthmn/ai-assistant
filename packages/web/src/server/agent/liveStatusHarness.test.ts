import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  type AssistantMessage,
  createModels,
  fauxAssistantMessage,
  fauxProvider,
  type FauxResponseFactory,
  fauxText,
  fauxToolCall,
  type Message,
} from "@earendil-works/pi-ai";
import { defineExtension, defineTool } from "@earendil-works/pi-durable";
import { openNodeSqliteStorage } from "@earendil-works/pi-durable/storage/sqlite/node";
import { pino } from "pino";
import { Type } from "typebox";
import { afterEach, beforeEach, describe, expect, it } from "vite-plus/test";

import { createAgentHarness } from "@/server/agent/agentHarness";
import { createAgentsExtension } from "@/server/agent/agentsExtension";
import {
  createLiveStatusExtension,
  LIVE_STATUS_EXTENSION_NAME,
} from "@/server/agent/liveStatusExtension";
import { FallbackState, withTiers } from "@/server/models/tiers";

const SECRET = "hunter2-very-long-secret-value";

function lastUserText(messages: Message[]): string {
  const last = messages.findLast((message) => message.role === "user");
  if (last === undefined) return "";
  if (typeof last.content === "string") return last.content;
  return last.content
    .flatMap((part) => (part.type === "text" ? [part.text] : []))
    .join("");
}

function hasTool(messages: Message[], name: string): boolean {
  return messages.some(
    (message) =>
      message.role === "system" &&
      (message.toolsAdded ?? []).some((tool) => tool.name === name),
  );
}

describe("live status in the agent harness", () => {
  const faux = fauxProvider({ models: [{ id: "faux" }] });
  const raw = createModels();
  raw.setProvider(faux.provider);
  const model = faux.getModel();
  const models = withTiers(raw, {
    tiers: () => ({
      medium: {
        primary: {
          provider: model.provider,
          modelId: model.id,
          thinkingLevel: "off",
        },
      },
    }),
    state: new FallbackState(),
    onSwitch: () => undefined,
  });
  let dir: string;
  let child: (
    messages: Message[],
    signal: AbortSignal | undefined,
  ) => Promise<AssistantMessage>;

  const route: FauxResponseFactory = (transcript, options) => {
    const messages = transcript.messages;
    if (hasTool(messages, "agent")) {
      const last = messages.at(-1);
      if (last?.role === "toolResult") return fauxAssistantMessage("ok");
      if (lastUserText(messages) === "go") {
        return fauxAssistantMessage(
          fauxToolCall("agent", {
            action: "start",
            tier: "medium",
            name: "flights",
            title: `Flights with ${SECRET}`,
            message: "Compare flights",
          }),
          { stopReason: "toolUse" },
        );
      }
      return fauxAssistantMessage("main idle");
    }
    return child(messages, options?.signal);
  };

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "ai-assistant-live-status-"));
    faux.setResponses(Array.from({ length: 100 }, () => route));
  });

  afterEach(async () => {
    faux.setResponses([]);
    await rm(dir, { recursive: true, force: true });
  });

  function open() {
    const redactor = {
      redact: (text: string) => text.replaceAll(SECRET, "[secret]"),
    };
    const harness = createAgentHarness({
      openStorage: () => openNodeSqliteStorage(join(dir, "agent.sqlite")),
      models,
      activeModel: () => ({ provider: model.provider, modelId: model.id }),
      logger: pino({ level: "silent" }),
      redactor,
    });
    const extensions = [
      createAgentsExtension({
        hold: () => () => undefined,
        redactor,
        logger: pino({ level: "silent" }),
      }),
      defineExtension({
        name: "test-tools",
        tools: [
          defineTool({
            name: "web_fetch",
            description: "Fetch a page.",
            parameters: Type.Object({ url: Type.String() }),
            execute: () =>
              Promise.resolve({ output: [{ type: "text", text: "page" }] }),
          }),
        ],
      }),
      createLiveStatusExtension({
        toolNames: ["web_fetch"],
        redactor,
        onChange: () => undefined,
      }),
    ];
    return { harness, extensions };
  }

  it("keeps the status of a working agent across a restart, redacted, and drops it once the agent stops", async () => {
    const gate = Promise.withResolvers<undefined>();
    child = async (messages, signal) => {
      const calls = messages.filter((m) => m.role === "toolResult").length;
      if (calls === 0) {
        return fauxAssistantMessage(
          fauxToolCall("web_fetch", {
            url: `https://${SECRET}@www.east.example/en`,
            step: `${"x".repeat(70)} ${SECRET}`,
          }),
          { stopReason: "toolUse" },
        );
      }
      const stopped = new Promise<"aborted">((resolve) => {
        signal?.addEventListener("abort", () => {
          resolve("aborted");
        });
      });
      if ((await Promise.race([gate.promise, stopped])) === "aborted") {
        return fauxAssistantMessage(fauxText(""), {
          stopReason: "aborted",
          errorMessage: "aborted",
        });
      }
      return fauxAssistantMessage(fauxText("done"));
    };
    let { harness, extensions } = open();
    await harness.start(extensions, {
      assistantExcluded: [LIVE_STATUS_EXTENSION_NAME],
    });
    let changes = 0;
    harness.watchWork(() => {
      changes++;
    });
    await harness.submit({ type: "input", content: "go", requestId: "go" });
    await expect
      .poll(async () => (await harness.liveStatuses())[0]?.detail?.kind)
      .toBe("fetch");
    const [before] = await harness.liveStatuses();
    expect(before?.title).toBe("Flights with [secret]");
    expect(before?.detail?.domains).toEqual(["east.example"]);
    expect(JSON.stringify(before)).not.toContain("hunter2");
    expect(changes).toBeGreaterThan(0);

    await harness.close();
    ({ harness, extensions } = open());
    await harness.start(extensions, {
      assistantExcluded: [LIVE_STATUS_EXTENSION_NAME],
    });
    await expect
      .poll(async () => (await harness.liveStatuses()).length)
      .toBe(1);
    expect((await harness.liveStatuses())[0]).toMatchObject({
      name: "flights",
      title: "Flights with [secret]",
      steps: before?.steps,
    });

    let afterRestart = 0;
    harness.watchWork(() => {
      afterRestart++;
    });
    gate.resolve(undefined);
    await expect.poll(() => harness.liveStatuses()).toEqual([]);
    expect(afterRestart).toBeGreaterThan(0);
    await harness.close();
  });
});
