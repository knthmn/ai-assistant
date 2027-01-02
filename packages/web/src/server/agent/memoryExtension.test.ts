import { tmpdir } from "node:os";

import {
  type Context as ModelContext,
  createModels,
  fauxAssistantMessage,
  fauxProvider,
  fauxToolCall,
} from "@earendil-works/pi-ai";
import { MemoryStorage } from "@earendil-works/pi-durable";
import { NodeExecutionEnv } from "@earendil-works/pi-durable/env/node";
import { afterEach, describe, expect, it } from "vite-plus/test";

import { createAgentHarness } from "@/server/agent/agentHarness";
import { useTestDependencies } from "@/server/testUtils";

const faux = fauxProvider();

async function* chunks(text: string) {
  await Promise.resolve();
  yield new TextEncoder().encode(text);
}

describe("memory extension", () => {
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
    await getContainer().cradle.agent.close();
    nukeAppState();
    faux.setResponses([]);
  });

  function call(name: string, args: Parameters<typeof fauxToolCall>[1]) {
    return fauxAssistantMessage(fauxToolCall(name, args), {
      stopReason: "toolUse",
    });
  }

  function reply(text: string) {
    return call("add_message", {
      text,
      thread: "main",
      level: "normal",
      status: "done",
    });
  }

  function lastToolText(context: ModelContext): string {
    return JSON.stringify(context.messages.at(-1));
  }

  async function send(text: string) {
    const { message, assistant } = getContainer().cradle;
    await assistant.replyTo(
      message.append({ author: "user", level: "normal", text }),
    );
  }

  async function startFreshContext() {
    await getContainer().cradle.agent.close();
  }

  it("saves a note that a fresh context finds with memory_search", async () => {
    let fresh = "";
    let found = "";
    faux.setResponses([
      call("memory_add_note", {
        content: "The user's robot is called Red.",
      }),
      reply("I will remember that."),
    ]);
    await send("Remember that my robot is called Red");

    await startFreshContext();
    faux.setResponses([
      (context) => {
        fresh = JSON.stringify(context);
        return call("memory_search", { query: "robot" });
      },
      (context) => {
        found = lastToolText(context);
        return reply("Red");
      },
    ]);
    await send("What is my robot called?");

    expect(fresh).not.toContain("The user's robot is called Red.");
    expect(found).toContain("The user's robot is called Red.");
  });

  it("keeps notes out of the prompt", async () => {
    getContainer()
      .cradle.memory.addNote("The dentist is Unit A in Room B.")
      ._unsafeUnwrap();
    let prompt = "";
    let found = "";
    faux.setResponses([
      (context) => {
        prompt = JSON.stringify(context);
        return call("memory_search", { query: "dentist" });
      },
      (context) => {
        found = lastToolText(context);
        return reply("Unit A");
      },
    ]);

    await send("Who is the dentist?");

    expect(prompt).not.toContain("Unit A");
    expect(found).toContain("The dentist is Unit A in Room B.");
  });

  it("updates and deletes notes", async () => {
    const { memory } = getContainer().cradle;
    const note = memory.addNote("Uses red ink.")._unsafeUnwrap();
    let updated: unknown;
    faux.setResponses([
      call("memory_update", { id: note.id, content: "Uses blue ink." }),
      () => {
        updated = memory.list().entries.map((entry) => entry.content);
        return call("memory_delete", { id: note.id });
      },
      reply("Done"),
    ]);

    await send("Switch to blue ink, then forget the ink color");

    expect(updated).toEqual(["Uses blue ink."]);
    expect(memory.list().entries).toEqual([]);
  });

  it("searches older chat messages", async () => {
    getContainer().cradle.message.append({
      author: "user",
      level: "normal",
      text: "The calendar ends in June 2040.",
    });
    let found = "";
    faux.setResponses([
      call("history_search", { query: "calendar", after: "2000-01-01" }),
      (context) => {
        found = lastToolText(context);
        return reply("June 2040");
      },
    ]);

    await send("When did I say the calendar ends?");

    expect(found).toContain("user: The calendar ends in June 2040.");
  });

  it("filters history by thread and tags each message", async () => {
    const { message, thread } = getContainer().cradle;
    const trip = thread.create({ title: "Trip" });
    const inThread = message.append({
      author: "user",
      level: "normal",
      text: "calendar for the trip",
      thread: trip.id,
    });
    message.append({ author: "user", level: "normal", text: "calendar main" });
    const found: string[] = [];
    faux.setResponses([
      call("history_search", { query: "calendar", thread: trip.id }),
      (context) => {
        found.push(lastToolText(context));
        return call("history_search", { query: "calendar", thread: "main" });
      },
      (context) => {
        found.push(lastToolText(context));
        return reply("Found");
      },
    ]);

    await send("Find calendar messages");

    expect(found[0]).toContain(
      `[thread ${trip.id}] [message ${inThread.id}] user: calendar for the trip`,
    );
    expect(found[0]).not.toContain("calendar main");
    expect(found[1]).toContain("[thread main]");
    expect(found[1]).not.toContain("for the trip");
  });

  it("tags a history message that replies to another", async () => {
    const { message } = getContainer().cradle;
    const original = message.append({
      author: "assistant",
      level: "normal",
      text: "Which visa?",
    });
    const answer = message.append({
      author: "user",
      level: "normal",
      text: "The tourist visa",
      replyToId: original.id,
    });
    let found = "";
    faux.setResponses([
      call("history_search", { query: "tourist" }),
      (context) => {
        found = lastToolText(context);
        return reply("Tourist");
      },
    ]);

    await send("Which visa did I pick?");

    expect(found).toContain(
      `[message ${answer.id}] [reply to ${original.id}] user: The tourist visa`,
    );
  });

  it("cuts long history messages and lists their files", async () => {
    const { message, upload } = getContainer().cradle;
    const files = (
      await upload.stage([{ name: "receipt.pdf", chunks: chunks("pdf") }])
    )._unsafeUnwrap();
    message.append({
      author: "user",
      level: "normal",
      text: `calendar ${"x".repeat(1500)}`,
      files,
    });
    let found = "";
    faux.setResponses([
      call("history_search", { query: "calendar" }),
      (context) => {
        found = lastToolText(context);
        return reply("Found it");
      },
    ]);

    await send("Find my calendar message");

    expect(found).toContain("[cut; 1509 characters in total]");
    expect(found).not.toContain("x".repeat(1000));
    expect(found).toContain("[file] receipt.pdf");
  });

  it("rejects an impossible date", async () => {
    let found = "";
    faux.setResponses([
      call("history_search", { query: "calendar", before: "2026-02-30" }),
      (context) => {
        found = lastToolText(context);
        return reply("Sorry");
      },
    ]);

    await send("Search");

    expect(found).toContain("real calendar dates");
    expect(found).toContain('"isError":true');
  });

  it("reports a missing note as a tool error", async () => {
    let found = "";
    faux.setResponses([
      call("memory_update", { id: "missing", content: "Likes tea." }),
      (context) => {
        found = lastToolText(context);
        return reply("Sorry");
      },
    ]);

    await send("Update my tea note");

    expect(found).toContain("No note has this id.");
    expect(found).toContain('"isError":true');
  });
});
