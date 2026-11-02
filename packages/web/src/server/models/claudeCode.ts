import type { Provider } from "@earendil-works/pi-ai";

import { claudeCodeProvider as vendoredClaudeCodeProvider } from "@/server/vendor/pi-claude-code/factory";

export const CLAUDE_CODE_PROVIDER = "claude-code";

export type ClaudeCodeRuntime = {
  command: string;
  configDir: string;
};

const HINTS = {
  install:
    "Claude Code is not installed on the server. Install it, or set CLAUDE_PATH to the claude program.",
  login: "Claude has no usable sign-in. Sign in again in Settings.",
};

export function claudeCodeProvider(runtime: ClaudeCodeRuntime): Provider {
  return vendoredClaudeCodeProvider({
    id: CLAUDE_CODE_PROVIDER,
    name: "Claude (Claude Code)",
    command: runtime.command,
    configDir: runtime.configDir,
    hints: HINTS,
  });
}
