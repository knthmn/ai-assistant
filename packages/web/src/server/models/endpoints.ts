import { randomInt } from "node:crypto";

import {
  type ApiKeyAuth,
  createProvider,
  type Model,
  type Provider,
} from "@earendil-works/pi-ai";
import { openAICompletionsApi } from "@earendil-works/pi-ai/api/openai-completions.lazy";

import type { CustomEndpointId, Endpoint } from "@/definitions/models.defn";

// bearer:disable javascript_lang_hardcoded_secret
export const KEYLESS_API_KEY = "unused";

const ID_ALPHABET = "abcdefghijklmnopqrstuvwxyz0123456789";

export function newEndpointId(taken: ReadonlySet<string>): CustomEndpointId {
  for (;;) {
    let suffix = "";
    for (let index = 0; index < 8; index++) {
      suffix += ID_ALPHABET.charAt(randomInt(ID_ALPHABET.length));
    }
    const id = `custom-${suffix}` as const;
    if (!taken.has(id)) return id;
  }
}

const endpointAuth: ApiKeyAuth = {
  name: "API key",
  resolve: ({ credential, signal }) => {
    signal.throwIfAborted();
    return Promise.resolve(
      credential?.key
        ? { auth: { apiKey: credential.key }, source: "stored credential" }
        : // bearer:disable javascript_lang_hardcoded_secret
          { auth: { apiKey: KEYLESS_API_KEY }, source: "no key" },
    );
  },
};

export function endpointModels(
  endpoint: Endpoint,
): Model<"openai-completions">[] {
  return endpoint.models.map((model) => ({
    id: model.id,
    name: model.name,
    api: "openai-completions",
    provider: endpoint.id,
    baseUrl: endpoint.baseUrl,
    reasoning: model.reasoning,
    input: model.images ? ["text", "image"] : ["text"],
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
    contextWindow: model.contextWindow,
    maxTokens: model.maxTokens,
  }));
}

export function createEndpointProvider(
  endpoint: Endpoint,
): Provider<"openai-completions"> {
  return createProvider({
    id: endpoint.id,
    name: endpoint.name,
    baseUrl: endpoint.baseUrl,
    auth: { apiKey: endpointAuth },
    models: endpointModels(endpoint),
    api: openAICompletionsApi(),
  });
}
