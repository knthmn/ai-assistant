import { mkdirSync } from "node:fs";
import { join } from "node:path";

import {
  createProvider,
  type OAuthAuth,
  type Provider,
  type SimpleStreamOptions,
} from "@earendil-works/pi-ai";
import { anthropicProvider } from "@earendil-works/pi-ai/providers/anthropic";

import {
  API_ID,
  CLAUDE_CODE_MODELS,
} from "@/server/vendor/pi-claude-code/model-catalog";
import { streamClaudeCode } from "@/server/vendor/pi-claude-code/stream";

export const CLAUDE_CODE_PROVIDER = "claude-code";

export type ClaudeCodeRuntime = {
  command: string;
  configDir: string;
};

function claudeOAuth(): OAuthAuth {
  const oauth = anthropicProvider().auth.oauth;
  if (oauth === undefined) throw new Error("Anthropic has no sign-in");
  return oauth;
}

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
