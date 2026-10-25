import { mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  type Context as ModelContext,
  createModels,
  fauxAssistantMessage,
  fauxProvider,
  fauxText,
  fauxToolCall,
} from "@earendil-works/pi-ai";
import { MemoryStorage } from "@earendil-works/pi-durable";
import { NodeExecutionEnv } from "@earendil-works/pi-durable/env/node";
import { afterEach, describe, expect, it } from "vite-plus/test";

import { createAgentHarness } from "@/server/agent/agentHarness";
import { BUNDLED_DOCS } from "@/server/docs/bundledDocs";
import { useTestDependencies } from "@/server/testUtils";
import { userTimeZone } from "@/server/timers/schedule";

const faux = fauxProvider();

function systemPrompt(context: ModelContext): string {
  const sections = new Map<string, string>();
  const tools = new Map<string, string>();
  for (const message of context.messages) {
    if (message.role !== "system") continue;
    for (const [key, value] of Object.entries(message.sections ?? {})) {
      if (value === null) sections.delete(key);
      else sections.set(key, value);
    }
    for (const tool of message.toolsRemoved ?? []) tools.delete(tool.name);
    for (const tool of message.toolsAdded ?? []) {
      tools.set(tool.name, describeTool(tool));
    }
  }
  const text = [
    ...sections.values(),
    "# Tools",
    ...[...tools].map(([name, description]) => `## ${name}\n${description}`),
  ].join("\n\n");
  return `${text.replaceAll(userTimeZone(), "<time zone>")}\n`;
}

function describeTool(tool: {
  description: string;
  parameters: unknown;
}): string {
  const properties =
    (
      tool.parameters as {
        properties?: Record<string, { description?: string }>;
      }
    ).properties ?? {};
  return [
    tool.description,
    ...Object.entries(properties).flatMap(([name, schema]) =>
      schema.description === undefined
        ? []
        : [`- ${name}: ${schema.description}`],
    ),
  ].join("\n");
}

function offersSubagentTool(context: ModelContext): boolean {
  return context.messages.some(
    (message) =>
      message.role === "system" &&
      (message.toolsAdded ?? []).some((tool) => tool.name === "subagent"),
  );
}

describe("system prompt", () => {
  const { getContainer, nukeAppState } = useTestDependencies({
    agent: ({ logger, redactor }) => {
      const models = createModels();
      models.setProvider(faux.provider);
      const model = faux.getModel();
      return createAgentHarness({
        openStorage: () => Promise.resolve(new MemoryStorage()),
        models,
        activeModel: () => ({ provider: model.provider, modelId: model.id }),
        logger,
        redactor,
        env: new NodeExecutionEnv({ cwd: tmpdir() }),
      });
    },
  });

  afterEach(async () => {
    const { agent, instructions, paths } = getContainer().cradle;
    await agent.close();
    await rm(paths.sandboxSkills, { recursive: true, force: true });
    nukeAppState();
    faux.setResponses([]);
    instructions.set("")._unsafeUnwrap();
  });

  it("matches the main agent and subagent prompts", async () => {
    const { assistant, instructions, message, paths } = getContainer().cradle;
    instructions.set("Reply in German.")._unsafeUnwrap();
    await mkdir(join(paths.sandboxSkills, "weather"), { recursive: true });
    await writeFile(
      join(paths.sandboxSkills, "weather", "SKILL.md"),
      "---\nname: weather\ndescription: Check the weather for a city.\n---\n",
    );
    let main = "";
    let subagent = "";
    let request = "";
    const childDone = Promise.withResolvers<undefined>();
    let mainCalls = 0;
    faux.setResponses(
      Array.from({ length: 10 }, () => (context: ModelContext) => {
        if (!offersSubagentTool(context)) {
          subagent = systemPrompt(context);
          childDone.resolve(undefined);
          return fauxAssistantMessage(fauxText("Done."));
        }
        mainCalls++;
        if (mainCalls === 1) {
          main = systemPrompt(context);
          request = JSON.stringify(context);
          return fauxAssistantMessage(
            fauxToolCall("subagent", {
              action: "start",
              name: "worker",
              message: "Count the files.",
            }),
            { stopReason: "toolUse" },
          );
        }
        return fauxAssistantMessage(fauxText("ok"));
      }),
    );

    await assistant.replyTo(
      message.append({ author: "user", level: "normal", text: "Hello" }),
    );
    await childDone.promise;

    await expect(main).toMatchFileSnapshot("__snapshots__/main-prompt.md");
    await expect(subagent).toMatchFileSnapshot(
      "__snapshots__/subagent-prompt.md",
    );
    const linked = [...request.matchAll(/\/app\/docs\/([\w./-]+\.md)/gu)].map(
      (match) => match[1] ?? "",
    );
    expect(linked.length).toBeGreaterThan(0);
    expect(linked.filter((path) => BUNDLED_DOCS[path] === undefined)).toEqual(
      [],
    );
  });
});
