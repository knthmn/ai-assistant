import { mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";

import {
  createModels,
  fauxAssistantMessage,
  fauxProvider,
  fauxToolCall,
} from "@earendil-works/pi-ai";
import { MemoryStorage } from "@earendil-works/pi-durable";
import { NodeExecutionEnv } from "@earendil-works/pi-durable/env/node";
import { afterEach, describe, expect, it } from "vite-plus/test";

import { INSTRUCTIONS_MAX_LENGTH } from "@/definitions/instructions.defn";
import { createAgentHarness } from "@/server/agent/agentHarness";
import { useTestDependencies } from "@/server/testUtils";

const faux = fauxProvider();

describe("instructions extension", () => {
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
    const { agent, paths } = getContainer().cradle;
    await agent.close();
    nukeAppState();
    faux.setResponses([]);
    await rm(paths.instructionsFile, { recursive: true, force: true });
  });

  function reply(text: string) {
    return fauxAssistantMessage(
      fauxToolCall("add_message", {
        text,
        thread: "main",
        level: "normal",
        status: "done",
      }),
      { stopReason: "toolUse" },
    );
  }

  async function promptFor(text: string): Promise<string> {
    const { message, assistant } = getContainer().cradle;
    let prompt = "";
    faux.setResponses([
      (context) => {
        prompt = JSON.stringify(context);
        return reply("Hi");
      },
    ]);
    await assistant.replyTo(
      message.append({ author: "user", level: "normal", text }),
    );
    return prompt;
  }

  it("has no section without instructions", async () => {
    expect(await promptFor("Hello")).not.toContain("<user-instructions>");
  });

  it("puts the user's instructions in the prompt of the next request", async () => {
    const { instructions } = getContainer().cradle;
    instructions.set("Reply in German.\n- No status updates.")._unsafeUnwrap();

    const first = await promptFor("Hello");
    instructions.set("Reply in French.")._unsafeUnwrap();
    const second = await promptFor("Hello again");
    instructions.set("")._unsafeUnwrap();
    const third = await promptFor("Hello once more");

    expect(first).toContain("<user-instructions>");
    expect(first).toContain("The user wrote these instructions for you");
    expect(first).toContain("They change your defaults.");
    expect(first).toContain(
      "They do not change your operating model or the rules.",
    );
    expect(first).not.toContain("do not apply to your report");
    expect(first).toContain("Reply in German.\\n- No status updates.");
    expect(second).toContain("Reply in French.");
    expect(third).toContain('"user-instructions":null');
  });

  it("cuts instructions that are longer than the limit", async () => {
    const { paths } = getContainer().cradle;
    await writeFile(
      paths.instructionsFile,
      `${"x".repeat(INSTRUCTIONS_MAX_LENGTH)}TAIL`,
    );

    const prompt = await promptFor("Hello");

    expect(prompt).toContain("x".repeat(INSTRUCTIONS_MAX_LENGTH));
    expect(prompt).not.toContain("TAIL");
  });

  it("keeps the last shown instructions when the file cannot be read", async () => {
    const { instructions, paths } = getContainer().cradle;
    instructions.set("Reply in German.")._unsafeUnwrap();
    await promptFor("Hello");

    await rm(paths.instructionsFile);
    await mkdir(paths.instructionsFile);
    const prompt = await promptFor("Hello again");

    expect(prompt).toContain("Reply in German.");
    expect(prompt).not.toContain('"user-instructions":null');
  });
});
