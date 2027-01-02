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

  it("sets the keep-awake time, shows it and clears it", async () => {
    sandbox.start(tmpdir());
    const seen: string[] = [];
    let untilDuringRun: Date | undefined;
    const collect =
      (next: () => ReturnType<typeof call>) =>
      (context: { messages: Message[] }) => {
        seen.push(JSON.stringify(context.messages.slice(-2)));
        return next();
      };
    const before = Date.now();
    faux.setResponses([
      (context) => {
        seen.push(JSON.stringify(context.messages));
        return call("keep_machine_awake", { minutes: 90, reason: "build" });
      },
      collect(() => {
        untilDuringRun = sandbox.awakeUntilValue;
        return call("release_machine", {});
      }),
      collect(() => call("release_machine", {})),
      collect(() =>
        call("add_message", {
          text: "Done",
          thread: "main",
          level: "normal",
          status: "done",
        }),
      ),
    ]);

    await send("Build the project in the background");

    expect(seen[0]).toContain("No keep-awake time is set.");
    expect(seen[1]).toContain("The machine stays awake until ");
    const untilMs = untilDuringRun?.getTime() ?? 0;
    expect(untilMs).toBeGreaterThanOrEqual(before + 90 * 60_000);
    expect(untilMs).toBeLessThanOrEqual(Date.now() + 90 * 60_000);
    expect(seen[2]).toContain(
      "Cleared the keep-awake time. The machine stops 15 minutes after its last use.",
    );
    expect(seen[3]).toContain("No keep-awake time was set.");
    expect(sandbox.awakeUntilValue).toBeUndefined();
    expect(
      getContainer()
        .cradle.activity.list({ limit: 50, minLevel: "info" })
        .entries.map((entry) => entry.text),
    ).toEqual(
      expect.arrayContaining([
        "Cleared the keep-awake time",
        expect.stringMatching(/^Kept the machine awake until .*: build$/),
      ]),
    );
  });

  it("shows the keep-awake time in the prompt and tells to set a timer", async () => {
    sandbox.start(tmpdir());
    sandbox.keepAwakeUntil(new Date(Date.now() + 60 * 60_000));
    let seen = "";
    faux.setResponses([
      (context) => {
        seen = JSON.stringify(context);
        return call("add_message", {
          text: "Ok",
          thread: "main",
          level: "normal",
          status: "done",
        });
      },
    ]);

    await send("How is the build?");

    expect(seen).toContain("The machine stays awake until ");
    expect(seen).toContain("also when nothing uses it.");
    expect(seen).toContain(
      "To check the work or to extend the time, set a timer with set_timer before the time ends.",
    );
  });

  it("rejects a blank reason", async () => {
    sandbox.start(tmpdir());
    let seen = "";
    faux.setResponses([
      call("keep_machine_awake", { minutes: 5, reason: "   " }),
      (context) => {
        seen = JSON.stringify(context.messages.at(-1));
        return call("add_message", {
          text: "Sorry",
          thread: "main",
          level: "normal",
          status: "done",
        });
      },
    ]);

    await send("Build the project in the background");

    expect(seen).toContain(
      "reason must not be blank. The keep-awake time was not changed.",
    );
    expect(sandbox.awakeUntilValue).toBeUndefined();
  });

  it("explains that the machine is not available", async () => {
    let seen = "";
    faux.setResponses([
      call("keep_machine_awake", { minutes: 5, reason: "build" }),
      (context) => {
        seen = JSON.stringify(context.messages.at(-1));
        return call("add_message", {
          text: "Sorry",
          thread: "main",
          level: "normal",
          status: "done",
        });
      },
    ]);

    await send("Build the project in the background");

    expect(seen).toContain(
      "The sandbox is unavailable: it is not started. The keep-awake time was not changed.",
    );
    expect(seen).toContain('"isError":true');
    expect(sandbox.awakeUntilValue).toBeUndefined();
  });
});
