import { existsSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type { Context } from "@earendil-works/chord/context";
import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import {
  createModels,
  fauxAssistantMessage,
  fauxProvider,
  fauxToolCall,
  type Message,
} from "@earendil-works/pi-ai";
import {
  MemoryStorage,
  type Seq,
  type StorageWrite,
} from "@earendil-works/pi-durable";
import { NodeExecutionEnv } from "@earendil-works/pi-durable/env/node";
import { createBashTool } from "@earendil-works/pi-durable/tools";
import { pino } from "pino";
import { afterAll, afterEach, describe, expect, it, vi } from "vite-plus/test";

import { createAgentHarness } from "@/server/agent/agentHarness";
import { createSecretBashTool } from "@/server/agent/secretsExtension";
import { AssistantService } from "@/server/services/AssistantService";
import { agentStateStub, useTestDependencies } from "@/server/testUtils";

const faux = fauxProvider();
const commits: string[] = [];

class RecordingStorage extends MemoryStorage {
  override commit(
    batches: readonly (readonly StorageWrite[])[],
    receive: (index: number, seq: Seq) => void,
    context: Context,
  ) {
    commits.push(JSON.stringify(batches));
    return super.commit(batches, receive, context);
  }
}

const machineDir = await mkdtemp(join(tmpdir(), "ai-assistant-secrets-"));

describe("secrets extension", () => {
  const { getContainer, nukeAppState } = useTestDependencies({
    agent: ({ logger, redactor }) => {
      const models = createModels();
      models.setProvider(faux.provider);
      const model = faux.getModel();
      return createAgentHarness({
        openStorage: () => Promise.resolve(new RecordingStorage()),
        models,
        activeModel: () => ({ provider: model.provider, modelId: model.id }),
        logger,
        redactor,
        env: new NodeExecutionEnv({ cwd: machineDir }),
      });
    },
  });

  afterEach(() => {
    nukeAppState();
    faux.setResponses([]);
    commits.length = 0;
  });

  afterAll(async () => {
    await rm(machineDir, { recursive: true, force: true });
  });

  function call(name: string, args: Parameters<typeof fauxToolCall>[1]) {
    return fauxAssistantMessage(fauxToolCall(name, args), {
      stopReason: "toolUse",
    });
  }

  function lastToolText(messages: readonly Message[]): string {
    return JSON.stringify(messages.at(-1));
  }

  async function send(text: string) {
    const { message, assistant } = getContainer().cradle;
    await assistant.replyTo(
      message.append({ author: "user", level: "normal", text }),
    );
  }

  function setValue(name: string, value: string) {
    const { secret } = getContainer().cradle;
    const current = secret.list().find((entry) => entry.key === name);
    if (current === undefined) throw new Error(`no secret ${name}`);
    secret
      .setValue({ id: current.id, revision: current.revision, value })
      ._unsafeUnwrap();
  }

  function declare(name: string, mode: "inject" | "reveal", hosts: string[]) {
    getContainer()
      .cradle.secret.declare({ key: name, mode, hosts })
      ._unsafeUnwrap();
  }

  it("keeps every bash parameter and adds secrets", () => {
    const base = createBashTool().parameters as {
      properties: Record<string, unknown>;
      required?: string[];
    };
    const wrapped = createSecretBashTool({
      prepare: () => Promise.reject(new Error("unused")),
    }).parameters as typeof base;

    expect(wrapped.properties).toMatchObject(base.properties);
    expect(Object.keys(wrapped.properties).sort()).toEqual(
      [...Object.keys(base.properties), "secrets"].sort(),
    );
    expect(wrapped.required ?? []).toEqual(base.required ?? []);
  });

  it("declares and lists secrets without values", async () => {
    const seen: string[] = [];
    faux.setResponses([
      call("declare_secret", {
        key: "notion",
        mode: "inject",
        hosts: ["api.notion.com"],
        group: "Notion",
      }),
      (context) => {
        seen.push(lastToolText(context.messages));
        return call("list_secrets", {});
      },
      (context) => {
        seen.push(lastToolText(context.messages));
        return call("add_message", {
          text: "Enter it in Settings",
          thread: "main",
          level: "normal",
          status: "done",
        });
      },
    ]);

    await send("Connect Notion");

    expect(seen[0]).toContain(
      "Declared notion. Ask the user to enter the value in Settings, or propose a new value with set_secret_value.",
    );
    expect(seen[1]).toContain("Hosts: api.notion.com");
    expect(seen[1]).toContain("Group: Notion");
    expect(seen[1]).toContain("Value: not set");
    expect(getContainer().cradle.secret.list()).toMatchObject([
      { key: "notion", mode: "inject", valueSet: false },
    ]);
  });

  it("gives a reveal value to one command and hides it from the model and storage", async () => {
    declare("anki", "reveal", []);
    const value = "hunter2-very-secret";
    setValue("anki", value);
    let toolText = "";
    let readText = "";
    faux.setResponses([
      call("bash", {
        command:
          'printf "pw=%s" "${PASS:0:5}"; sleep 0.2; printf "%s\\n" "${PASS:5}"; printf "%s" "$PASS" > saved.txt',
        secrets: { PASS: "anki" },
      }),
      (context) => {
        toolText = lastToolText(context.messages);
        return call("read", { path: join(machineDir, "saved.txt") });
      },
      (context) => {
        readText = lastToolText(context.messages);
        return call("add_message", {
          text: "done",
          thread: "main",
          level: "normal",
          status: "done",
        });
      },
    ]);

    await send("Log in to Anki");

    expect(toolText).toContain("pw=[secret anki]");
    expect(readText).toContain("[secret anki]");
    expect(toolText + readText).not.toContain(value);
    expect(commits.join("\n")).not.toContain(value);
    expect(commits.join("\n")).not.toContain("hunter");
  });

  it("hides a secret value in a chat reply", async () => {
    declare("anki", "reveal", []);
    setValue("anki", "hunter2-very-secret");

    await getContainer().cradle.assistant.sendReply(
      {
        text: "pw hunter2-very-secret",
        level: "normal",
        thread: "main",
        sourceId: "s:tool:1",
        files: [],
      },
      undefined,
      BACKGROUND_CONTEXT,
    );

    const [reply] = getContainer().cradle.message.list({ limit: 1 }).messages;
    expect(reply?.text).toBe("pw [secret anki]");
  });

  it("gives an inject secret only a placeholder", async () => {
    declare("notion", "inject", ["api.notion.com"]);
    setValue("notion", "real-notion-token");
    let toolText = "";
    faux.setResponses([
      call("bash", {
        command: 'printf "%s" "$NOTION_API_TOKEN"',
        secrets: { NOTION_API_TOKEN: "notion" },
      }),
      (context) => {
        toolText = lastToolText(context.messages);
        return call("add_message", {
          text: "ok",
          thread: "main",
          level: "normal",
          status: "done",
        });
      },
    ]);

    await send("Check Notion");

    expect(toolText).toMatch(/AIA_SECRET_[0-9a-f]{32}/);
    expect(toolText).not.toContain("real-notion-token");
  });

  it("does not run a command whose secret has no value", async () => {
    declare("anki", "reveal", []);
    let toolText = "";
    faux.setResponses([
      call("bash", {
        command: "touch ran.txt",
        secrets: { PASS: "anki" },
      }),
      (context) => {
        toolText = lastToolText(context.messages);
        return call("add_message", {
          text: "Please enter it",
          thread: "main",
          level: "normal",
          status: "done",
        });
      },
    ]);

    await send("Log in");

    expect(toolText).toContain("The secret anki has no value.");
    expect(toolText).toContain("The command did not run.");
    expect(existsSync(join(machineDir, "ran.txt"))).toBe(false);
  });

  it("rejects an invalid environment variable name", async () => {
    declare("anki", "reveal", []);
    setValue("anki", "long-enough");
    let toolText = "";
    faux.setResponses([
      call("bash", { command: "true", secrets: { "BAD-NAME": "anki" } }),
      (context) => {
        toolText = lastToolText(context.messages);
        return call("add_message", {
          text: "fixed",
          thread: "main",
          level: "normal",
          status: "done",
        });
      },
    ]);

    await send("Try");

    expect(toolText).toContain("BAD-NAME is not a valid environment variable");
  });

  it("hides a replaced value in later output", async () => {
    declare("anki", "reveal", []);
    setValue("anki", "old-secret-value");
    setValue("anki", "new-secret-value");
    let toolText = "";
    faux.setResponses([
      call("bash", { command: "echo old-secret-value new-secret-value" }),
      (context) => {
        toolText = lastToolText(context.messages);
        return call("add_message", {
          text: "ok",
          thread: "main",
          level: "normal",
          status: "done",
        });
      },
    ]);

    await send("Echo");

    expect(toolText).toContain("[secret anki] [secret anki]");
    expect(toolText).not.toContain("secret-value");
  });

  async function runTool(
    name: string,
    args: Parameters<typeof fauxToolCall>[1],
  ) {
    let toolText = "";
    faux.setResponses([
      call(name, args),
      (context) => {
        toolText = lastToolText(context.messages);
        return call("add_message", {
          text: "ok",
          thread: "main",
          level: "normal",
          status: "done",
        });
      },
    ]);
    await send("Go");
    return toolText;
  }

  function find(name: string) {
    return getContainer()
      .cradle.secret.list()
      .find((entry) => entry.key === name);
  }

  function approve(name: string) {
    const current = find(name);
    if (current === undefined) throw new Error(`no secret ${name}`);
    getContainer()
      .cradle.secret.approve({ id: current.id, revision: current.revision })
      ._unsafeUnwrap();
  }

  function activeValue(name: string) {
    return getContainer()
      .cradle.secretRuntime.list()
      .find((entry) => entry.key === name)?.value;
  }

  it("renames a secret without a value at once and retires the old key", async () => {
    declare("anki", "reveal", []);

    const toolText = await runTool("declare_secret", {
      key: "anki",
      newKey: "anki-password",
      mode: "reveal",
    });

    expect(toolText).toContain("Renamed anki to anki-password.");
    expect(toolText).toContain("Update the skills");
    expect(find("anki")).toBeUndefined();
    expect(find("anki-password")).toBeDefined();
  });

  it("asks for approval to rename a secret with a value", async () => {
    declare("anki", "reveal", []);
    setValue("anki", "hunter2-very-secret");

    const toolText = await runTool("declare_secret", {
      key: "anki",
      newKey: "anki-password",
      mode: "reveal",
    });

    expect(toolText).toContain("waits until the user approves it");
    expect(toolText).toContain("key anki-password");
    expect(find("anki")?.pending?.key).toBe("anki-password");
  });

  it("deletes a secret without a value at once", async () => {
    declare("anki", "reveal", []);

    const toolText = await runTool("delete_secret", { key: "anki" });

    expect(toolText).toContain("Deleted anki.");
    expect(find("anki")).toBeUndefined();
  });

  it("asks for approval to delete a secret with a value and withdraws it", async () => {
    declare("anki", "reveal", []);
    setValue("anki", "hunter2-very-secret");

    const deleted = await runTool("delete_secret", { key: "anki" });
    expect(deleted).toContain("its deletion waits");
    expect(deleted).toContain("Pending, waiting for approval: deletion");

    const withdrawn = await runTool("withdraw_secret_change", { key: "anki" });
    expect(withdrawn).toContain("Withdrew the pending change of anki.");
    expect(find("anki")?.pending).toBeNull();

    const again = await runTool("withdraw_secret_change", { key: "anki" });
    expect(again).toContain("anki has no pending change.");
  });

  it("proposes a generated value that the model never sees", async () => {
    declare("db-password", "reveal", []);

    const toolText = await runTool("set_secret_value", { key: "db-password" });

    expect(toolText).toContain("Proposed a generated value for db-password.");
    expect(find("db-password")).toMatchObject({
      valueSet: false,
      pending: { source: "generate" },
    });
    approve("db-password");
    const value = activeValue("db-password") ?? "";
    expect(value).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(toolText).not.toContain(value);
    expect(commits.join("\n")).not.toContain(value);
  });

  it("proposes the standard output of a command without showing output or errors", async () => {
    declare("cli-token", "reveal", []);

    const toolText = await runTool("set_secret_value", {
      key: "cli-token",
      command:
        "printf 'tok-%s%s\\n' abcd efgh1234; printf '%s%s' stderr- marker-text >&2",
    });

    expect(toolText).toContain("Proposed a command value for cli-token.");
    expect(find("cli-token")?.pending?.source).toBe("command");
    const stored = commits.join("\n");
    for (const text of [toolText, stored]) {
      expect(text).not.toContain("abcdefgh1234");
      expect(text).not.toContain("tok-abcd");
      expect(text).not.toContain("stderr-marker-text");
    }
    approve("cli-token");
    expect(activeValue("cli-token")).toBe("tok-abcdefgh1234");
  });

  it("proposes nothing when the command fails and hides its output", async () => {
    declare("cli-token", "reveal", []);

    const toolText = await runTool("set_secret_value", {
      key: "cli-token",
      command:
        "printf '%s%s' leak ed-stdout; printf '%s%s' leak ed-stderr >&2; exit 3",
    });

    expect(toolText).toContain("The command exited with code 3.");
    expect(toolText).not.toContain("leaked-");
    expect(commits.join("\n")).not.toContain("leaked-");
    expect(find("cli-token")?.pending).toBeNull();
  });

  it("stops a command whose output is too long", async () => {
    declare("cli-token", "reveal", []);

    const toolText = await runTool("set_secret_value", {
      key: "cli-token",
      command: "yes overflow | sed s/$/-text/ | head -c 100000",
    });

    expect(toolText).toContain("so it was stopped");
    expect(toolText).not.toContain("overflow-text");
    expect(find("cli-token")?.pending).toBeNull();
  });

  it("limits stderr even when stdout fits", async () => {
    declare("cli-token", "reveal", []);
    const toolText = await runTool("set_secret_value", {
      key: "cli-token",
      command: "printf '%s%s' short -token; yes overflow | head -c 20000 >&2",
    });
    expect(toolText).toContain("so it was stopped");
    expect(toolText).not.toContain("short-token");
    expect(find("cli-token")?.pending).toBeNull();
  });

  it("redacts output from a stale command without proposing or retrying it", async () => {
    declare("cli-token", "reveal", []);
    const { secret, redactor } = getContainer().cradle;
    const propose = secret.proposeValue.bind(secret);
    const spy = vi
      .spyOn(secret, "proposeValue")
      .mockImplementationOnce((input) => {
        setValue("cli-token", "user-input");
        return propose(input);
      });
    try {
      const text = await runTool("set_secret_value", {
        key: "cli-token",
        command: "printf '%s%s' issued -token",
      });
      expect(text).toContain("The command ran");
      expect(text).not.toContain("issued-token");
      expect(commits.join("\n")).not.toContain("issued-token");
      expect(redactor.redact("issued-token")).toBe("[secret cli-token]");
      expect(spy).toHaveBeenCalledTimes(1);
      expect(find("cli-token")?.pending).toBeNull();
      expect(activeValue("cli-token")).toBe("user-input");
    } finally {
      spy.mockRestore();
    }
  });

  it("does not run the command while another change is pending", async () => {
    declare("anki", "reveal", []);
    setValue("anki", "hunter2-very-secret");
    getContainer().cradle.secret.remove("anki")._unsafeUnwrap();

    const toolText = await runTool("set_secret_value", {
      key: "anki",
      command: "touch proposed.txt; echo new-value-123",
    });

    expect(toolText).toContain("The command did not run.");
    expect(existsSync(join(machineDir, "proposed.txt"))).toBe(false);
  });

  it("hides secret values in agent error logs", async () => {
    declare("anki", "reveal", []);
    setValue("anki", "hunter2-very-secret");
    const lines: string[] = [];
    const logger = pino(
      { level: "debug" },
      { write: (line: string) => lines.push(line) },
    );
    const cradle = getContainer().cradle;
    const assistant = new AssistantService({
      ...cradle,
      logger,
      agent: {
        start: () => Promise.resolve(),
        submit: () =>
          Promise.reject(new Error("provider said hunter2-very-secret")),
        enqueue: () => Promise.resolve(),
        ...agentStateStub(),
        abortConversation: () => Promise.resolve(),
        abortTask: () => Promise.resolve(),
        close: () => Promise.resolve(),
      },
    });

    await assistant.replyTo(
      cradle.message.append({ author: "user", level: "normal", text: "hi" }),
    );

    const logged = lines.join("\n");
    expect(logged).toContain("provider said [secret anki]");
    expect(logged).not.toContain("hunter2-very-secret");
  });
});
