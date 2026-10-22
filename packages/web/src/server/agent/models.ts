import { mkdirSync } from "node:fs";
import { join } from "node:path";

import {
  type AuthContext,
  createModels,
  createProvider,
  type CredentialStore,
  type Provider,
  type SimpleStreamOptions,
} from "@earendil-works/pi-ai";
import { registerBunOAuthFlows } from "@earendil-works/pi-ai/bun-oauth";

import { CLAUDE_CODE_PROVIDER, claudeOAuth } from "@/server/agent/claudeSignIn";
import {
  API_ID,
  CLAUDE_CODE_MODELS,
} from "@/server/vendor/pi-claude-code/model-catalog";
import { streamClaudeCode } from "@/server/vendor/pi-claude-code/stream";

export const AGENT_MODEL = {
  provider: CLAUDE_CODE_PROVIDER,
  modelId: "claude-sonnet-5-5",
} as const;

export type ClaudeCodeRuntime = {
  command: string;
  configDir: string;
};

const storedCredentialsOnly: AuthContext = {
  env: () => Promise.resolve(undefined),
  fileExists: () => Promise.resolve(false),
};

export function claudeCodeProvider(
  runtime: ClaudeCodeRuntime,
): Provider<typeof API_ID> {
  const workDir = join(runtime.configDir, "workspace");

  const stream = (
    model: Parameters<typeof streamClaudeCode>[0],
    context: Parameters<typeof streamClaudeCode>[1],
    options?: SimpleStreamOptions,
  ) => {
    mkdirSync(workDir, { recursive: true, mode: 0o700 });
    return streamClaudeCode(model, context, {
      ...options,
      env: {
        ...(options?.apiKey === undefined
          ? {}
          : { CLAUDE_CODE_OAUTH_TOKEN: options.apiKey }),
        PI_CLAUDE_CODE_CONFIG_DIR: runtime.configDir,
        PI_CLAUDE_CODE_CWD: workDir,
        PI_CLAUDE_CODE_COMMAND: runtime.command,
      },
    });
  };

  return createProvider({
    id: CLAUDE_CODE_PROVIDER,
    name: "Claude (Claude Code)",
    auth: { oauth: claudeOAuth() },
    models: CLAUDE_CODE_MODELS.map((model) => ({
      ...model,
      provider: CLAUDE_CODE_PROVIDER,
    })),
    api: { stream, streamSimple: stream },
  });
}

export function createAgentModels(
  credentials: CredentialStore,
  claude: ClaudeCodeRuntime,
) {
  registerBunOAuthFlows();
  const models = createModels({
    credentials,
    authContext: storedCredentialsOnly,
  });
  models.setProvider(claudeCodeProvider(claude));
  return models;
}
