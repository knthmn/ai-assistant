import { describe, expect, it } from "vite-plus/test";

import { EndpointConfig, type Endpoint } from "@/definitions/models.defn";
import {
  createEndpointProvider,
  newEndpointId,
} from "@/server/models/endpoints";

const endpoint: Endpoint = {
  id: "custom-abcdefgh",
  name: "LM Studio",
  baseUrl: "http://127.0.0.1:1234/v1",
  models: [
    {
      id: "llava",
      name: "LLaVA",
      contextWindow: 4096,
      maxTokens: 1024,
      images: true,
      reasoning: false,
    },
  ],
};

describe("endpoints", () => {
  it("builds an OpenAI-compatible provider from the endpoint", () => {
    const provider = createEndpointProvider(endpoint);

    expect(provider).toMatchObject({
      id: "custom-abcdefgh",
      name: "LM Studio",
      baseUrl: "http://127.0.0.1:1234/v1",
    });
    expect(provider.getModels()).toEqual([
      {
        id: "llava",
        name: "LLaVA",
        api: "openai-completions",
        provider: "custom-abcdefgh",
        baseUrl: "http://127.0.0.1:1234/v1",
        reasoning: false,
        input: ["text", "image"],
        cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
        contextWindow: 4096,
        maxTokens: 1024,
      },
    ]);
  });

  it("resolves the stored key or the placeholder key", async () => {
    const auth = createEndpointProvider(endpoint).auth.apiKey;
    const signal = new AbortController().signal;
    const ctx = {
      env: () => Promise.resolve(undefined),
      fileExists: () => Promise.resolve(false),
    };

    await expect(auth?.resolve({ ctx, signal })).resolves.toMatchObject({
      auth: { apiKey: "unused" },
    });
    await expect(
      auth?.resolve({ ctx, signal, credential: { type: "api_key", key: "k" } }),
    ).resolves.toMatchObject({ auth: { apiKey: "k" } });
  });

  it("makes ids that are not taken", () => {
    const id = newEndpointId(new Set());
    expect(id).toMatch(/^custom-[a-z0-9]{8}$/);
  });

  it("validates the endpoint configuration", () => {
    const valid = {
      name: "x",
      baseUrl: "https://gateway.example/v1/",
      models: endpoint.models,
    };
    expect(EndpointConfig.parse(valid).baseUrl).toBe(
      "https://gateway.example/v1",
    );
    for (const baseUrl of [
      "ftp://gateway.example/v1",
      "https://gateway.example/v1?key=1",
      "https://gateway.example/v1#x",
      "https://user@gateway.example/v1",
      "gateway.example/v1",
    ]) {
      expect(EndpointConfig.safeParse({ ...valid, baseUrl }).success).toBe(
        false,
      );
    }
    const [model] = endpoint.models;
    if (model === undefined) throw new Error("no model");
    expect(
      EndpointConfig.safeParse({
        ...valid,
        models: [{ ...model, maxTokens: 8192 }],
      }).success,
    ).toBe(false);
    expect(
      EndpointConfig.safeParse({ ...valid, models: [model, model] }).success,
    ).toBe(false);
    expect(EndpointConfig.safeParse({ ...valid, models: [] }).success).toBe(
      false,
    );
  });
});
