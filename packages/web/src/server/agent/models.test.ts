import { mkdtempSync, realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { InMemoryCredentialStore } from "@earendil-works/pi-ai";
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vite-plus/test";

import { AGENT_MODEL, createAgentModels } from "@/server/agent/models";
import { createFakeClaude } from "@/server/testFakeClaude";

const ENVIRONMENT_NAMES = [
  "ANTHROPIC_API_KEY",
  "ANTHROPIC_AUTH_TOKEN",
  "CLAUDE_CODE_OAUTH_TOKEN",
  "SERVER_SECRET",
];

describe("createAgentModels", () => {
  beforeEach(() => {
    for (const name of ENVIRONMENT_NAMES) {
      vi.stubEnv(name, `${name.toLowerCase()}-from-env`);
    }
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  function setup() {
    const claude = createFakeClaude();
    const configDir = realpathSync(
      mkdtempSync(join(tmpdir(), "ai-assistant-claude-")),
    );
    const credentials = new InMemoryCredentialStore();
    const models = createAgentModels(credentials, {
      command: claude.command,
      configDir,
    });
    const model = models.getModel(AGENT_MODEL.provider, AGENT_MODEL.modelId);
    if (model === undefined) throw new Error("agent model missing");
    const send = () =>
      models.completeSimple(
        model,
        { messages: [{ role: "user", content: "Hi", timestamp: Date.now() }] },
        { maxRetries: 0 },
      );
    return { claude, configDir, credentials, send };
  }

  it("does not run claude without a stored sign-in", async () => {
    const { claude, send } = setup();

    const message = await send();

    expect(message.stopReason).toBe("error");
    expect(claude.calls()).toEqual([]);
  });

  it("runs claude with the stored token and its own folders", async () => {
    const { claude, configDir, credentials, send } = setup();
    await credentials.modify(AGENT_MODEL.provider, () =>
      Promise.resolve({
        type: "oauth",
        access: "sk-ant-oat01-test",
        refresh: "refresh",
        expires: Date.now() + 3_600_000,
      }),
    );

    const message = await send();

    expect(message.stopReason).toBe("stop");
    const [call] = claude.calls();
    expect(call?.env["CLAUDE_CODE_OAUTH_TOKEN"]).toBe("sk-ant-oat01-test");
    expect(call?.env["CLAUDE_CONFIG_DIR"]).toBe(configDir);
    expect(call?.cwd).toBe(join(configDir, "workspace"));
    expect(call?.env["ANTHROPIC_API_KEY"]).toBeUndefined();
    expect(call?.env["SERVER_SECRET"]).toBeUndefined();
  });
});
