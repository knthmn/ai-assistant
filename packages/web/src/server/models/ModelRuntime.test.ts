import {
  type CredentialStore,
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

import { ModelProviderId } from "@/definitions/models.defn";
import { ModelCatalogs } from "@/server/models/ModelCatalogs";
import { createAgentModels } from "@/server/models/ModelRuntime";
import type { ModelSettings } from "@/server/models/ModelSettingsStore";

const defaults: ModelSettings = {
  tiers: {},
  endpoints: [],
  providers: {
    openrouter: { region: "global", zdr: true, denyDataCollection: true },
    anthropic: { inferenceGeo: "global" },
    openai: { region: "global" },
  },
};

function settingsOf(change: Partial<ModelSettings["providers"]> = {}) {
  let current: ModelSettings = {
    ...defaults,
    providers: { ...defaults.providers, ...change },
  };
  return {
    read: () => current,
    set(next: Partial<ModelSettings["providers"]>) {
      current = { ...current, providers: { ...current.providers, ...next } };
    },
  };
}

const NO_CLAUDE = {
  command: "/nonexistent/claude",
  configDir: "/nonexistent/claude-config",
};

const NO_CATALOGS = new ModelCatalogs("/nonexistent/catalog.json", NO_CLAUDE);

async function send(
  credentials: CredentialStore,
  settings: ReturnType<typeof settingsOf>,
  provider: string,
  modelId: string,
) {
  const models = createAgentModels(
    credentials,
    settings,
    NO_CLAUDE,
    NO_CATALOGS,
  );
  const model = models.getModel(provider, modelId);
  if (model === undefined) throw new Error(`${provider}/${modelId} missing`);

  const requests: { url: string; body: Record<string, unknown> }[] = [];
  const fetch = async (input: string | URL | Request, init?: RequestInit) => {
    const request = new Request(input, init);
    requests.push({
      url: request.url,
      body: (await request.json()) as Record<string, unknown>,
    });
    return new Response(
      JSON.stringify({ error: { type: "test", message: "x" } }),
      { status: 400, headers: { "content-type": "application/json" } },
    );
  };

  const message = await models
    .streamSimple(
      model,
      { messages: [{ role: "user", content: "Hi", timestamp: Date.now() }] },
      { fetch, maxRetries: 0 },
    )
    .result();
  return { message, requests };
}

async function withKey(provider: string, key = "test-key") {
  const credentials = new InMemoryCredentialStore();
  await credentials.modify(provider, () =>
    Promise.resolve({ type: "api_key", key }),
  );
  return credentials;
}

const OPENROUTER_CHAT = "openai/gpt-4o-mini";
const OPENROUTER_MESSAGES = "anthropic/claude-haiku-4.5";

describe("createAgentModels", () => {
  beforeEach(() => {
    vi.stubEnv("ANTHROPIC_API_KEY", "from-env");
    vi.stubEnv("OPENROUTER_API_KEY", "from-env");
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("registers every catalog provider", () => {
    const models = createAgentModels(
      new InMemoryCredentialStore(),
      settingsOf(),
      NO_CLAUDE,
      NO_CATALOGS,
    );

    expect(models.getProviders().map((provider) => provider.id)).toEqual(
      ModelProviderId.options,
    );
  });

  it("ignores credentials in the environment", async () => {
    const { message, requests } = await send(
      new InMemoryCredentialStore(),
      settingsOf(),
      "anthropic",
      "claude-haiku-4-5",
    );

    expect(message.stopReason).toBe("error");
    expect(requests).toEqual([]);
  });

  it("uses only the sign-in methods of the catalog", async () => {
    const credentials = new InMemoryCredentialStore();
    await credentials.modify("anthropic", () =>
      Promise.resolve({
        type: "oauth",
        access: "sk-ant-oat01-test",
        refresh: "refresh",
        expires: Date.now() + 3_600_000,
      }),
    );

    const { requests } = await send(
      credentials,
      settingsOf(),
      "anthropic",
      "claude-haiku-4-5",
    );

    expect(requests).toEqual([]);
  });

  it("sends Anthropic requests with the stored key and inference geo", async () => {
    const settings = settingsOf();
    const credentials = await withKey("anthropic");

    const global = await send(
      credentials,
      settings,
      "anthropic",
      "claude-haiku-4-5",
    );
    settings.set({ anthropic: { inferenceGeo: "us" } });
    const us = await send(
      credentials,
      settings,
      "anthropic",
      "claude-haiku-4-5",
    );

    expect(global.requests[0]?.body).not.toHaveProperty("inference_geo");
    expect(us.requests[0]?.body).toMatchObject({ inference_geo: "us" });
  });

  it("applies the OpenRouter privacy options to both endpoints", async () => {
    const credentials = await withKey("openrouter");
    const settings = settingsOf();

    for (const modelId of [OPENROUTER_CHAT, OPENROUTER_MESSAGES]) {
      const { requests } = await send(
        credentials,
        settings,
        "openrouter",
        modelId,
      );
      expect(requests[0]?.url).toMatch(/^https:\/\/openrouter\.ai\/api\//);
      expect(requests[0]?.body["provider"]).toMatchObject({
        zdr: true,
        data_collection: "deny",
      });
    }
  });

  it("routes OpenRouter requests to the chosen region", async () => {
    const credentials = await withKey("openrouter");
    const settings = settingsOf({
      openrouter: { region: "eu", zdr: false, denyDataCollection: false },
    });

    for (const modelId of [OPENROUTER_CHAT, OPENROUTER_MESSAGES]) {
      const { requests } = await send(
        credentials,
        settings,
        "openrouter",
        modelId,
      );
      expect(requests[0]?.url).toMatch(/^https:\/\/eu\.openrouter\.ai\/api\//);
      const routing = requests[0]?.body["provider"] as
        | Record<string, unknown>
        | undefined;
      expect(routing?.["zdr"]).toBeUndefined();
      expect(routing?.["data_collection"]).toBeUndefined();
    }
  });

  it("routes OpenAI API-key requests to the chosen region", async () => {
    const credentials = await withKey("openai");
    const settings = settingsOf({ openai: { region: "eu" } });

    const { requests } = await send(credentials, settings, "openai", "gpt-4.1");

    expect(requests[0]?.url).toBe("https://eu.api.openai.com/v1/responses");
  });
});
