import { tmpdir } from "node:os";

import {
  createModels,
  fauxAssistantMessage,
  fauxProvider,
  fauxToolCall,
  type Message,
} from "@earendil-works/pi-ai";
import { MemoryStorage } from "@earendil-works/pi-durable";
import { NodeExecutionEnv } from "@earendil-works/pi-durable/env/node";
import { afterEach, describe, expect, it } from "vite-plus/test";

import { createAgentHarness } from "@/server/agent/agentHarness";
import { createFakeBrowserSandbox } from "@/server/browser/fakeBrowserSandbox";
import { useTestDependencies } from "@/server/testUtils";

const faux = fauxProvider();

describe("keep-awake extension", () => {
  const sandbox = createFakeBrowserSandbox(() => undefined);
  const { getContainer, nukeAppState } = useTestDependencies({
    sandbox,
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
    getContainer().cradle.keepAwake.release();
    await getContainer().cradle.agent.close();
    sandbox.stop();
    nukeAppState();
    faux.setResponses([]);
  });

  function call(name: string, args: Parameters<typeof fauxToolCall>[1]) {
    return fauxAssistantMessage(fauxToolCall(name, args), {
      stopReason: "toolUse",
    });
  }

  async function send(text: string) {
    const { message, assistant } = getContainer().cradle;
    await assistant.start();
    await assistant.replyTo(
      message.append({ author: "user", level: "normal", text }),
    );
  }

  it("keeps the machine awake, shows the lease and releases it", async () => {
    sandbox.start(tmpdir());
    const seen: string[] = [];
    let awakeDuringRun = 0;
    const collect =
      (next: () => ReturnType<typeof call>) =>
      (context: { messages: Message[] }) => {
        seen.push(JSON.stringify(context.messages.slice(-2)));
        return next();
      };
    faux.setResponses([
      (context) => {
        seen.push(JSON.stringify(context.messages));
        return call("keep_machine_awake", { minutes: 90, reason: "build" });
      },
      collect(() => {
        awakeDuringRun = sandbox.awake;
        return call("release_machine", {});
      }),
      collect(() => call("release_machine", {})),
      collect(() => call("add_message", { text: "Done", level: "normal" })),
    ]);

    await send("Build the project in the background");

    expect(seen[0]).toContain("call keep_machine_awake with the minutes");
    expect(seen[0]).toContain("No keep-awake lease is active.");
    expect(seen[1]).toContain("The machine stays awake until ");
    expect(seen[1]).toContain("A keep-awake lease is active until ");
    expect(seen[1]).toContain("Reason: build");
    expect(awakeDuringRun).toBe(1);
    expect(seen[2]).toContain(
      "Released the keep-awake lease. The machine stops a minute after its last use.",
    );
    expect(seen[3]).toContain("No keep-awake lease was active.");
    expect(sandbox.awake).toBe(0);
    expect(
      getContainer()
        .cradle.activity.list({ limit: 50, minLevel: "info" })
        .entries.map((entry) => entry.text),
    ).toEqual(
      expect.arrayContaining([
        "Released the keep-awake lease: build",
        expect.stringMatching(/^Kept the machine awake until .*: build$/),
      ]),
    );
  });

  it("explains that the machine is not available", async () => {
    let seen = "";
    faux.setResponses([
      call("keep_machine_awake", { minutes: 5, reason: "build" }),
      (context) => {
        seen = JSON.stringify(context.messages.at(-1));
        return call("add_message", { text: "Sorry", level: "normal" });
      },
    ]);

    await send("Build the project in the background");

    expect(seen).toContain(
      "The sandbox is unavailable: it is not started. The lease was not changed.",
    );
    expect(seen).toContain('"isError":true');
    expect(sandbox.awake).toBe(0);
  });
});
