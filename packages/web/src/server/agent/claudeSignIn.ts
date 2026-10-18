import type { OAuthAuth } from "@earendil-works/pi-ai";
import { anthropicProvider } from "@earendil-works/pi-ai/providers/anthropic";

export const CLAUDE_CODE_PROVIDER = "claude-code";

export function claudeOAuth(): OAuthAuth {
  const oauth = anthropicProvider().auth.oauth;
  if (oauth === undefined) throw new Error("Anthropic has no sign-in");
  return oauth;
}
