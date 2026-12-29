import type { Provider } from "@earendil-works/pi-ai";
import { anthropicProvider } from "@earendil-works/pi-ai/providers/anthropic";
import { cerebrasProvider } from "@earendil-works/pi-ai/providers/cerebras";
import { deepseekProvider } from "@earendil-works/pi-ai/providers/deepseek";
import { fireworksProvider } from "@earendil-works/pi-ai/providers/fireworks";
import { googleProvider } from "@earendil-works/pi-ai/providers/google";
import { groqProvider } from "@earendil-works/pi-ai/providers/groq";
import { minimaxProvider } from "@earendil-works/pi-ai/providers/minimax";
import { mistralProvider } from "@earendil-works/pi-ai/providers/mistral";
import { moonshotaiProvider } from "@earendil-works/pi-ai/providers/moonshotai";
import { openaiProvider } from "@earendil-works/pi-ai/providers/openai";
import { openaiCodexProvider } from "@earendil-works/pi-ai/providers/openai-codex";
import { openrouterProvider } from "@earendil-works/pi-ai/providers/openrouter";
import { togetherProvider } from "@earendil-works/pi-ai/providers/together";
import { xaiProvider } from "@earendil-works/pi-ai/providers/xai";
import { zaiProvider } from "@earendil-works/pi-ai/providers/zai";

import type { ModelProviderId } from "@/definitions/models.defn";
import {
  CLAUDE_CODE_PROVIDER,
  type ClaudeCodeRuntime,
  claudeCodeProvider,
} from "@/server/models/claudeCode";
import type { ModelCatalogs } from "@/server/models/ModelCatalogs";

export type ProviderEntry = {
  create: (claude: ClaudeCodeRuntime) => Provider;
  apiKey: boolean;
  oauth: boolean;
};

const apiKeyOnly = (create: () => Provider): ProviderEntry => ({
  create,
  apiKey: true,
  oauth: false,
});

export const PROVIDERS: Record<ModelProviderId, ProviderEntry> = {
  "claude-code": {
    create: (claude) => claudeCodeProvider(claude),
    apiKey: false,
    oauth: true,
  },
  anthropic: apiKeyOnly(anthropicProvider),
  openai: { create: openaiProvider, apiKey: true, oauth: true },
  "openai-codex": { create: openaiCodexProvider, apiKey: false, oauth: true },
  openrouter: apiKeyOnly(openrouterProvider),
  google: apiKeyOnly(googleProvider),
  deepseek: apiKeyOnly(deepseekProvider),
  moonshotai: apiKeyOnly(moonshotaiProvider),
  zai: apiKeyOnly(zaiProvider),
  minimax: apiKeyOnly(minimaxProvider),
  mistral: apiKeyOnly(mistralProvider),
  xai: apiKeyOnly(xaiProvider),
  groq: apiKeyOnly(groqProvider),
  cerebras: apiKeyOnly(cerebrasProvider),
  together: apiKeyOnly(togetherProvider),
  fireworks: apiKeyOnly(fireworksProvider),
};

export function createCatalogProvider(
  id: ModelProviderId,
  claude: ClaudeCodeRuntime,
  catalogs: Pick<ModelCatalogs, "offered" | "claudeRoute">,
): Provider {
  const entry = PROVIDERS[id];
  const provider =
    id === CLAUDE_CODE_PROVIDER
      ? claudeCodeProvider(claude, (model) => catalogs.claudeRoute(model.id))
      : entry.create(claude);
  const auth = {
    ...(entry.apiKey && provider.auth.apiKey !== undefined
      ? { apiKey: provider.auth.apiKey }
      : {}),
    ...(entry.oauth && provider.auth.oauth !== undefined
      ? { oauth: provider.auth.oauth }
      : {}),
  };
  return { ...provider, auth, getModels: () => catalogs.offered(id) };
}
