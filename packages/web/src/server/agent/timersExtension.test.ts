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
import { eq } from "drizzle-orm";
import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  it,
  vi,
} from "vite-plus/test";

import { createAgentHarness } from "@/server/agent/agentHarness";
import { timerTable } from "@/server/database/timer.schema";
import { useTestDependencies } from "@/server/testUtils";

const faux = fauxProvider();
const ZONE = "Europe/Berlin";

describe("timers extension", () => {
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
  let previousZone: string | undefined;

  beforeAll(() => {
    previousZone = process.env["TZ"];
    process.env["TZ"] = ZONE;
  });

  afterAll(() => {
    if (previousZone === undefined) delete process.env["TZ"];
    else process.env["TZ"] = previousZone;
  });

  afterEach(async () => {
    await getContainer().cradle.agent.close();
    nukeAppState();
    faux.setResponses([]);
  });

  function call(name: string, args: Parameters<typeof fauxToolCall>[1]) {
    return fauxAssistantMessage(fauxToolCall(name, args), {
      stopReason: "toolUse",
    });
  }

  function lastText(messages: readonly Message[]): string {
    return JSON.stringify(messages.at(-1));
  }

  async function send(text: string) {
    const { message, assistant } = getContainer().cradle;
    await assistant.replyTo(
      message.append({ author: "user", level: "normal", text }),
    );
  }

  function nextYear(time: string) {
    return `${String(new Date().getFullYear() + 1)}-${time}`;
  }

  it("sets, lists, changes and cancels timers in the user's time zone", async () => {
    const seen: string[] = [];
    let system = "";
    const at = nextYear("01-15T09:30");
    const collect =
      (next: () => ReturnType<typeof call>) =>
      (context: { messages: Message[] }) => {
        seen.push(lastText(context.messages));
        return next();
      };
    faux.setResponses([
      (context) => {
        system = JSON.stringify(context.messages);
        return call("set_timer", { note: "Call the dentist", at });
      },
      collect(() => call("list_timers", {})),
      collect(() => {
        const id = getContainer().cradle.timer.list()[0]?.id ?? "";
        return call("set_timer", { id, cron: "0 8 * * 1-5" });
      }),
      collect(() => {
        const id = getContainer().cradle.timer.list()[0]?.id ?? "";
        return call("cancel_timer", { id });
      }),
      collect(() =>
        call("add_message", {
          text: "Done",
          thread: "main",
          level: "normal",
          status: "done",
        }),
      ),
    ]);

    await send("Remind me to call the dentist");

    expect(system).toContain(`Times are in the user's time zone, ${ZONE}.`);
    expect(seen[0]).toMatch(/Set timer [0-9a-f-]+\./);
    expect(seen[0]).toContain(`Schedule: once at ${at} (${ZONE})`);
    expect(seen[0]).toContain(`Next run: ${at.replace("T", " ")} +01:00`);
    expect(seen[0]).toContain("Note: Call the dentist");
    expect(seen[1]).toContain(`Schedule: once at ${at} (${ZONE})`);
    expect(seen[2]).toMatch(/Changed timer [0-9a-f-]+\./);
    expect(seen[2]).toContain(`Schedule: cron 0 8 * * 1-5 (${ZONE})`);
    expect(seen[3]).toMatch(/Cancelled timer [0-9a-f-]+\./);
    expect(getContainer().cradle.timer.list()).toEqual([]);
  });

  it("explains a rejected timer and an unknown id", async () => {
    const seen: string[] = [];
    faux.setResponses([
      call("set_timer", { note: "Spam", cron: "* * * * *" }),
      (context) => {
        seen.push(lastText(context.messages));
        return call("cancel_timer", { id: "missing" });
      },
      (context) => {
        seen.push(lastText(context.messages));
        return call("add_message", {
          text: "Sorry",
          thread: "main",
          level: "normal",
          status: "done",
        });
      },
    ]);

    await send("Ping me every minute");

    expect(seen[0]).toContain(
      "runs more often than every 5 minutes. Use a less frequent schedule. The timer was not changed.",
    );
    expect(seen[0]).toContain('"isError":true');
    expect(seen[1]).toContain(
      "There is no timer with the id missing. Use list_timers to see your timers.",
    );
  });

  it("wakes the agent with the note when a timer is due", async () => {
    const { timer, database, assistant, message } = getContainer().cradle;
    await assistant.start();
    const created = timer
      .create({ note: "Tell the user to stretch", at: nextYear("01-15T09:30") })
      ._unsafeUnwrap();
    database
      .update(timerTable)
      .set({ nextRunAt: new Date(Date.now() - 1000) })
      .where(eq(timerTable.id, created.id))
      .run();
    let wake = "";
    faux.setResponses([
      (context) => {
        wake = lastText(context.messages);
        return call("add_message", {
          text: "Time to stretch",
          thread: "main",
          level: "normal",
          status: "done",
        });
      },
    ]);

    await timer.fireDue({ startedAt: new Date(0) });

    await vi.waitFor(() => {
      expect(message.list({ limit: 10 }).messages.map((m) => m.text)).toEqual([
        "Time to stretch",
      ]);
    });
    expect(wake).toContain(`[timer ${created.id}] Due `);
    expect(wake).toContain("Tell the user to stretch");
    expect(timer.list()).toEqual([]);
  });
});
