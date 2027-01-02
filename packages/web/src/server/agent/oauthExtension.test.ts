import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type { Context } from "@earendil-works/chord/context";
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
import { afterAll, afterEach, describe, expect, it } from "vite-plus/test";

import { createAgentHarness } from "@/server/agent/agentHarness";
import {
  oauthConfiguration,
  seedOAuthAccount,
  seedOAuthIntegration,
} from "@/server/oauth/oauthLifecycleTestUtils";
import { useTestDependencies } from "@/server/testUtils";

const faux = fauxProvider();
const writes: string[] = [];
const machineDir = await mkdtemp(join(tmpdir(), "ai-assistant-oauth-tools-"));

class RecordingStorage extends MemoryStorage {
  override commit(
    batches: readonly (readonly StorageWrite[])[],
    receive: (index: number, seq: Seq) => void,
    context: Context,
  ) {
    writes.push(JSON.stringify(batches));
    return super.commit(batches, receive, context);
  }
}

function call(name: string, args: Parameters<typeof fauxToolCall>[1]) {
  return fauxAssistantMessage(fauxToolCall(name, args), {
    stopReason: "toolUse",
  });
}

describe("OAuth agent tools", () => {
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
    writes.length = 0;
  });

  afterAll(async () => {
    await rm(machineDir, { recursive: true, force: true });
  });

  async function send() {
    const { message, assistant } = getContainer().cradle;
    await assistant.replyTo(
      message.append({
        author: "user",
        level: "normal",
        text: "Use the linked account",
      }),
    );
  }

  it("declares generic configuration and lists only public metadata", async () => {
    const seen: string[] = [];
    const configuration = oauthConfiguration({ identity: { type: "none" } });
    faux.setResponses([
      call("declare_oauth_integration", {
        key: "mail",
        description: "Mail",
        scopes: ["read"],
        configuration,
      }),
      (context) => {
        seen.push(JSON.stringify(context.messages));
        return call("list_oauth", {});
      },
      (context) => {
        seen.push(JSON.stringify(context.messages));
        return call("add_message", {
          text: "Approve Mail in Settings.",
          thread: "main",
          level: "normal",
          status: "done",
        });
      },
    ]);

    await send();

    expect(getContainer().cradle.oauth.list().integrations[0]).toMatchObject({
      key: "mail",
      activeConfiguration: null,
    });
    expect(seen.join("\n")).toContain("pendingConfiguration");
    expect(seen.join("\n")).toContain("https://test.local/oauth/callback");
  });

  it("returns an inject placeholder without revealing host credentials", async () => {
    const cradle = getContainer().cradle;
    const configuration = oauthConfiguration({ identity: { type: "none" } });
    const integration = seedOAuthIntegration(cradle, {
      configuration,
      clientSecret: "host-only-client-secret",
    });
    const account = seedOAuthAccount(cradle, integration.id, {
      expiresAt: new Date(Date.now() + 3_600_000),
      accessToken: "oauth-access-value",
      refreshToken: "host-only-refresh-value",
    });
    cradle.oauthRuntime.publish();
    const seen: string[] = [];
    faux.setResponses([
      call("bash", {
        command: "printf '%s' \"$TOKEN\"",
        secrets: { TOKEN: "oauth:mail/1" },
      }),
      (context) => {
        seen.push(JSON.stringify(context.messages));
        return call("list_oauth", {});
      },
      (context) => {
        seen.push(JSON.stringify(context.messages));
        return call("add_message", {
          text: "Done",
          thread: "main",
          level: "normal",
          status: "done",
        });
      },
    ]);

    await send();

    expect(seen.join("\n")).toContain(account.placeholder);
    for (const value of [
      "oauth-access-value",
      "host-only-client-secret",
      "host-only-refresh-value",
    ]) {
      expect(seen.join("\n")).not.toContain(value);
      expect(writes.join("\n")).not.toContain(value);
    }
  });

  it("redacts approved reveal output before progress and provider requests", async () => {
    const cradle = getContainer().cradle;
    const integration = seedOAuthIntegration(cradle, {
      configuration: oauthConfiguration({
        allowReveal: true,
        identity: { type: "none" },
      }),
    });
    seedOAuthAccount(cradle, integration.id, {
      accessToken: "oauth-revealed-value",
      expiresAt: new Date(Date.now() + 3_600_000),
    });
    cradle.oauthRuntime.publish();
    const seen: Message[][] = [];
    faux.setResponses([
      call("bash", {
        command: "printf '%s' \"$TOKEN\"",
        secrets: { TOKEN: { oauth: "oauth:mail/1", mode: "reveal" } },
      }),
      (context) => {
        seen.push(context.messages);
        return call("add_message", {
          text: "Done",
          thread: "main",
          level: "normal",
          status: "done",
        });
      },
    ]);

    await send();

    expect(JSON.stringify(seen)).toContain("[secret oauth:mail/1]");
    expect(JSON.stringify(seen)).not.toContain("oauth-revealed-value");
    expect(writes.join("\n")).not.toContain("oauth-revealed-value");
  });

  it("rejects unapproved reveal before running the command", async () => {
    const cradle = getContainer().cradle;
    const integration = seedOAuthIntegration(cradle);
    seedOAuthAccount(cradle, integration.id, {
      expiresAt: new Date(Date.now() + 3_600_000),
    });
    cradle.oauthRuntime.publish();
    let result = "";
    faux.setResponses([
      call("bash", {
        command: "printf 'command-ran'",
        secrets: { TOKEN: { oauth: "oauth:mail/1", mode: "reveal" } },
      }),
      (context) => {
        result = JSON.stringify(context.messages.at(-1));
        return call("add_message", {
          text: "Approve reveal in Settings.",
          thread: "main",
          level: "normal",
          status: "done",
        });
      },
    ]);

    await send();

    expect(result).toContain('"isError":true');
    expect(result).toContain("The command did not run");
    expect(result).not.toContain("command-ran");
  });
});
