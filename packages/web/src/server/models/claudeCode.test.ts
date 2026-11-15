import { mkdtempSync, realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  type AssistantMessage,
  type AuthContext,
  createModels,
  InMemoryCredentialStore,
} from "@earendil-works/pi-ai";
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vite-plus/test";

import {
  CLAUDE_CODE_PROVIDER,
  claudeCodeProvider,
} from "@/server/models/claudeCode";
import { createFakeClaude } from "@/server/testFakeClaude";
import {
  makeReplayDiagnostic,
  NATIVE_REPLAY_DIAGNOSTIC,
} from "@/server/vendor/pi-claude-code/transcript";

const ENVIRONMENT_NAMES = [
  "ANTHROPIC_API_KEY",
  "ANTHROPIC_AUTH_TOKEN",
  "CLAUDE_CODE_OAUTH_TOKEN",
  "SERVER_SECRET",
];

const storedCredentialsOnly: AuthContext = {
  env: () => Promise.resolve(undefined),
  fileExists: () => Promise.resolve(false),
};

function signIn(credentials: InMemoryCredentialStore) {
  return credentials.modify(CLAUDE_CODE_PROVIDER, () =>
    Promise.resolve({
      type: "oauth",
      access: "sk-ant-oat01-test",
      refresh: "refresh",
      expires: Date.now() + 3_600_000,
    }),
  );
}

describe("claudeCodeProvider", () => {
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
    const models = createModels({
      credentials,
      authContext: storedCredentialsOnly,
    });
    models.setProvider(
      claudeCodeProvider({ command: claude.command, configDir }),
    );
    const model = models.getModel(CLAUDE_CODE_PROVIDER, "claude-sonnet-5-5");
    if (model === undefined) throw new Error("Claude model missing");
    const send = () =>
      models.completeSimple(
        model,
        { messages: [{ role: "user", content: "Hi", timestamp: Date.now() }] },
        { maxRetries: 0 },
      );
    return { claude, configDir, credentials, models, model, send };
  }

  it("does not run claude without a stored sign-in", async () => {
    const { claude, send } = setup();

    const message = await send();

    expect(message.stopReason).toBe("error");
    expect(claude.calls()).toEqual([]);
  });

  it("runs claude with the stored token and its own folders", async () => {
    const { claude, configDir, credentials, send } = setup();
    await signIn(credentials);

    const message = await send();

    expect(message.stopReason).toBe("stop");
    const [call] = claude.calls();
    expect(call?.env["CLAUDE_CODE_OAUTH_TOKEN"]).toBe("sk-ant-oat01-test");
    expect(call?.env["CLAUDE_CONFIG_DIR"]).toBe(configDir);
    expect(call?.cwd).toBe(join(configDir, "workspace"));
    expect(call?.env["ANTHROPIC_API_KEY"]).toBeUndefined();
    expect(call?.env["SERVER_SECRET"]).toBeUndefined();
    expect(call?.env["CLAUDE_CODE_ENTRYPOINT"]).toBe("pi-agent");
  });

  it("uses the lowest adaptive effort when thinking is off on a model that cannot turn it off", async () => {
    const { claude, credentials, send } = setup();
    await signIn(credentials);

    await send();

    expect(claude.calls().at(-1)?.extraBody).toMatchObject({
      thinking: { type: "adaptive" },
      output_config: { effort: "low" },
    });
  });

  it("removes filtered sections from stored system messages before it stores them again", async () => {
    const { credentials, models, model } = setup();
    await signIn(credentials);
    const previous: AssistantMessage = {
      role: "assistant",
      content: [{ type: "text", text: "OK" }],
      api: model.api,
      provider: model.provider,
      model: model.id,
      usage: {
        input: 0,
        output: 0,
        cacheRead: 0,
        cacheWrite: 0,
        totalTokens: 0,
        cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
      },
      stopReason: "stop",
      timestamp: Date.now(),
    };
    previous.diagnostics = [
      makeReplayDiagnostic(
        {
          id: "m_old",
          role: "assistant",
          content: [{ type: "text", text: "OK" }],
        },
        previous,
        [
          {
            role: "system",
            content: [
              {
                type: "text",
                text: "# Environment\nYou have been invoked in the following environment: \n - Primary working directory: /srv/private\n\nToday's date is 2026-11-10.",
              },
            ],
          },
        ],
      ) as never,
    ];

    const message = await models.completeSimple(
      model,
      {
        messages: [
          { role: "user", content: "Hi", timestamp: Date.now() },
          previous,
          { role: "user", content: "Again", timestamp: Date.now() },
        ],
      },
      { maxRetries: 0 },
    );

    expect(message.stopReason).toBe("stop");
    const stored = JSON.stringify(
      message.diagnostics?.find(
        (item) => item.type === NATIVE_REPLAY_DIAGNOSTIC,
      ),
    );
    expect(stored).toContain("Today's date is 2026-11-10.");
    expect(stored).not.toContain("/srv/private");
  });
});
