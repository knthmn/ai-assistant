import {
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";

import { call } from "@orpc/server";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import {
  type AgentSelection,
  type EndpointDraft,
  ENDPOINTS_MAX,
  isCustomEndpointId,
  type ModelSettingsDto,
  ModelChoice,
  type TierSlotRole,
} from "@/definitions/models.defn";
import { modelsRouter } from "@/server/endpoints/models.router";
import { syncEndpoints } from "@/server/models/ModelRuntime";
import { DEFAULT_PROVIDER_OPTIONS } from "@/server/models/ModelSettingsStore";
import { TIER_PROVIDER } from "@/server/models/tiers";
import { useTestDependencies } from "@/server/testUtils";

const haiku: AgentSelection = {
  provider: "anthropic",
  modelId: "claude-haiku-4-5",
  thinkingLevel: "low",
};
const gpt: AgentSelection = {
  provider: "openai",
  modelId: "gpt-4.1",
  thinkingLevel: "off",
};

describe("modelsRouter", () => {
  const { getContainer, signedInHeaders } = useTestDependencies();

  afterEach(async () => {
    vi.unstubAllGlobals();
    const { paths, modelRuntime } = getContainer().cradle;
    for (const { providerId } of await modelRuntime.credentials.list()) {
      await modelRuntime.credentials.delete(providerId);
    }
    modelRuntime.settings.update(() => ({
      tiers: {},
      endpoints: [],
      providers: DEFAULT_PROVIDER_OPTIONS,
    }));
    syncEndpoints(modelRuntime.models, []);
    rmSync(paths.modelSettingsFile, { force: true });
    modelRuntime.fallback.clear();
  });

  function context() {
    return {
      context: { headers: signedInHeaders(), cradle: getContainer().cradle },
    };
  }

  function statusOf(settings: ModelSettingsDto, id: string) {
    return settings.providers.find((provider) => provider.id === id)?.status;
  }

  function setSlot(
    tier: ModelChoice,
    role: TierSlotRole,
    selection: AgentSelection | null,
  ) {
    return call(modelsRouter.setTierSlot, { tier, role, selection }, context());
  }

  it("starts with no models and the privacy defaults", async () => {
    const settings = await call(modelsRouter.get, undefined, context());

    expect(settings).toMatchObject({
      tiers: { assistant: null, small: null, medium: null, large: null },
      ready: false,
      fallbackActive: [],
      options: DEFAULT_PROVIDER_OPTIONS,
    });
    expect(settings.providers.every(({ status }) => status === "none")).toBe(
      true,
    );
  });

  it("saves a provider key and options without returning the key", async () => {
    const settings = await call(
      modelsRouter.saveProvider,
      {
        provider: "openrouter",
        key: " sk-or-secret ",
        options: { region: "eu", zdr: false, denyDataCollection: true },
      },
      context(),
    );

    expect(statusOf(settings, "openrouter")).toBe("apiKey");
    expect(settings.options.openrouter).toEqual({
      region: "eu",
      zdr: false,
      denyDataCollection: true,
    });
    expect(JSON.stringify(settings)).not.toContain("sk-or-secret");
    await expect(
      getContainer().cradle.modelRuntime.credentials.read("openrouter"),
    ).resolves.toEqual({ type: "api_key", key: "sk-or-secret" });
  });

  it("keeps the saved key when only options change", async () => {
    await call(
      modelsRouter.saveProvider,
      { provider: "anthropic", key: "key" },
      context(),
    );

    await call(
      modelsRouter.saveProvider,
      { provider: "anthropic", options: { inferenceGeo: "us" } },
      context(),
    );

    await expect(
      getContainer().cradle.modelRuntime.credentials.read("anthropic"),
    ).resolves.toEqual({ type: "api_key", key: "key" });
  });

  it("rejects options of another provider and keys for sign-in providers", async () => {
    await expect(
      call(
        modelsRouter.saveProvider,
        { provider: "anthropic", options: { region: "eu" } },
        context(),
      ),
    ).rejects.toMatchObject({ code: "INVALID_OPTIONS" });
    await expect(
      call(
        modelsRouter.saveProvider,
        { provider: "openai-codex", key: "key" },
        context(),
      ),
    ).rejects.toMatchObject({ code: "API_KEY_NOT_SUPPORTED" });
  });

  it("reports Claude Code and removes the Claude sign-in with its folder", async () => {
    const { modelRuntime } = getContainer().cradle;
    await modelRuntime.credentials.modify("claude-code", () =>
      Promise.resolve({
        type: "oauth",
        access: "access",
        refresh: "refresh",
        expires: Date.now() + 3_600_000,
      }),
    );
    mkdirSync(modelRuntime.claude.configDir, { recursive: true });
    writeFileSync(join(modelRuntime.claude.configDir, "state.json"), "{}");

    const before = await call(modelsRouter.get, undefined, context());
    expect(before.claudeCode).toEqual({ found: false, version: null });
    expect(statusOf(before, "claude-code")).toBe("oauth");
    expect(
      before.providers.find((provider) => provider.id === "claude-code"),
    ).toMatchObject({ acceptsApiKey: false, signIn: "claude-code" });

    const after = await call(
      modelsRouter.removeProvider,
      { provider: "claude-code" },
      context(),
    );

    expect(statusOf(after, "claude-code")).toBe("none");
    expect(existsSync(modelRuntime.claude.configDir)).toBe(false);
  });

  it("removes a provider and resets its options", async () => {
    await call(
      modelsRouter.saveProvider,
      {
        provider: "openrouter",
        key: "key",
        options: { region: "us", zdr: false, denyDataCollection: false },
      },
      context(),
    );

    const settings = await call(
      modelsRouter.removeProvider,
      { provider: "openrouter" },
      context(),
    );

    expect(statusOf(settings, "openrouter")).toBe("none");
    expect(settings.options.openrouter).toEqual(
      DEFAULT_PROVIDER_OPTIONS.openrouter,
    );
  });

  it("lists the tiers on their fallback and clears the state of a changed tier", async () => {
    const { modelRuntime } = getContainer().cradle;
    await setSlot("medium", "primary", haiku);
    await setSlot("large", "primary", haiku);
    const until = Date.now() + 60_000;
    const start = (tier: ModelChoice) => {
      modelRuntime.fallback.start({
        tier,
        primary: haiku,
        fallback: gpt,
        error: `${tier} down`,
        until,
      });
    };
    const active = async () =>
      (await call(modelsRouter.get, undefined, context())).fallbackActive.map(
        (item) => item.tier,
      );
    for (const tier of ModelChoice.options) start(tier);

    expect(
      (await call(modelsRouter.get, undefined, context())).fallbackActive,
    ).toContainEqual({
      tier: "large",
      until: new Date(until).toISOString(),
      error: "large down",
    });
    await setSlot("large", "primary", gpt);
    expect(await active()).toEqual(["assistant", "small", "medium"]);

    start("large");
    await setSlot("medium", "primary", gpt);
    expect(await active()).toEqual(["large"]);
  });

  it("sets the primary and fallback models of each tier", async () => {
    await call(
      modelsRouter.saveProvider,
      { provider: "anthropic", key: "key" },
      context(),
    );

    await setSlot("medium", "primary", haiku);
    await setSlot("medium", "fallback", gpt);
    const settings = await setSlot("large", "primary", gpt);

    expect(settings).toMatchObject({
      tiers: {
        small: null,
        medium: { primary: haiku, fallback: gpt },
        large: { primary: gpt, fallback: null },
      },
      ready: true,
    });
    const { modelSettingsFile } = getContainer().cradle.paths;
    expect(JSON.parse(readFileSync(modelSettingsFile, "utf8"))).toMatchObject({
      tiers: {
        medium: { primary: haiku, fallback: gpt },
        large: { primary: gpt },
      },
    });

    const cleared = await setSlot("medium", "fallback", null);
    expect(cleared.tiers.medium).toEqual({ primary: haiku, fallback: null });
    await setSlot("large", "fallback", haiku);
    const removed = await setSlot("large", "primary", null);
    expect(removed.tiers.large).toBeNull();
  });

  it("saves and resets the assistant independently of Medium", async () => {
    await call(
      modelsRouter.saveProvider,
      { provider: "anthropic", key: "key" },
      context(),
    );
    await setSlot("medium", "primary", gpt);
    await setSlot("medium", "fallback", haiku);
    const own = await setSlot("assistant", "primary", gpt);
    expect(own.tiers.assistant).toEqual({ primary: gpt, fallback: null });
    expect(own.ready).toBe(false);
    await expect(
      setSlot("assistant", "primary", { ...gpt, thinkingLevel: "high" }),
    ).rejects.toMatchObject({ code: "UNSUPPORTED_THINKING_LEVEL" });
    await setSlot("medium", "fallback", null);
    const changed = await setSlot("medium", "primary", haiku);
    expect(changed.tiers.assistant).toEqual(own.tiers.assistant);
    await expect(
      call(modelsRouter.status, undefined, context()),
    ).resolves.toEqual({ ready: false });
    const reset = await setSlot("assistant", "primary", null);
    expect(reset.tiers.assistant).toBeNull();
    expect(reset.ready).toBe(true);
  });

  it("is not ready when the primary provider has no credential", async () => {
    await setSlot("medium", "primary", gpt);

    await expect(
      call(modelsRouter.status, undefined, context()),
    ).resolves.toEqual({ ready: false });
  });

  it("rejects unknown models, unsupported levels, a duplicate fallback and missing primaries", async () => {
    await expect(
      setSlot("medium", "primary", { ...haiku, modelId: "missing" }),
    ).rejects.toMatchObject({ code: "MODEL_NOT_FOUND" });
    await expect(
      setSlot("medium", "fallback", { ...gpt, thinkingLevel: "high" }),
    ).rejects.toMatchObject({ code: "UNSUPPORTED_THINKING_LEVEL" });
    await expect(setSlot("small", "fallback", gpt)).rejects.toMatchObject({
      code: "PRIMARY_REQUIRED",
    });
    await setSlot("medium", "primary", haiku);
    await expect(
      setSlot("medium", "fallback", { ...haiku, thinkingLevel: "off" }),
    ).rejects.toMatchObject({ code: "SAME_FALLBACK" });
    await setSlot("medium", "fallback", gpt);
    await expect(setSlot("medium", "primary", gpt)).rejects.toMatchObject({
      code: "SAME_FALLBACK",
    });
    await expect(setSlot("medium", "primary", null)).rejects.toMatchObject({
      code: "MEDIUM_REQUIRED",
    });
  });

  it("tests a draft key against the primary model with the draft options", async () => {
    await setSlot("medium", "primary", haiku);
    const requests: { url: string; body: string; key: string | null }[] = [];
    vi.stubGlobal(
      "fetch",
      async (input: RequestInfo | URL, init?: RequestInit) => {
        const request = new Request(input, init);
        requests.push({
          url: request.url,
          body: await request.text(),
          key: request.headers.get("x-api-key"),
        });
        return new Response(
          JSON.stringify({
            type: "error",
            error: {
              type: "authentication_error",
              message: "bad key draft-key",
            },
          }),
          { status: 401, headers: { "content-type": "application/json" } },
        );
      },
    );

    const result = await call(
      modelsRouter.testProvider,
      {
        provider: "anthropic",
        key: "draft-key",
        options: { inferenceGeo: "us" },
      },
      context(),
    );

    expect(result).toMatchObject({
      ok: false,
      model: "Claude Haiku 4.5 (latest)",
    });
    expect(!result.ok && result.message).not.toContain("draft-key");
    expect(requests).toHaveLength(1);
    expect(requests[0]?.key).toBe("draft-key");
    expect(JSON.parse(requests[0]?.body ?? "{}")).toMatchObject({
      model: "claude-haiku-4-5",
      inference_geo: "us",
    });
    await expect(
      getContainer().cradle.modelRuntime.credentials.read("anthropic"),
    ).resolves.toBeUndefined();
    expect(
      getContainer().cradle.modelRuntime.settings.read().providers.anthropic,
    ).toEqual({ inferenceGeo: "global" });
  });

  it("refuses a code when no sign-in waits for one", async () => {
    await expect(
      call(
        modelsRouter.answerLogin,
        { flowId: "missing", value: "http://127.0.0.1:1455/auth/callback" },
        context(),
      ),
    ).rejects.toMatchObject({ code: "LOGIN_NOT_WAITING" });
  });

  describe("endpoints", () => {
    const ollama: EndpointDraft = {
      name: "Ollama",
      baseUrl: "http://10.0.0.5:11434/v1/",
      models: [
        {
          id: "qwen3:32b",
          name: "Qwen3 32B",
          contextWindow: 32_768,
          maxTokens: 8192,
          images: false,
          reasoning: true,
        },
      ],
    };

    function endpointOf(settings: ModelSettingsDto) {
      const found = settings.providers.find(
        (provider) => provider.endpoint !== null,
      );
      if (found === undefined || !isCustomEndpointId(found.id)) {
        throw new Error("no endpoint");
      }
      return { ...found, id: found.id };
    }

    function recordRequests(status = 401) {
      const requests: { url: string; authorization: string | null }[] = [];
      vi.stubGlobal("fetch", (input: RequestInfo | URL, init?: RequestInit) => {
        const request = new Request(input, init);
        requests.push({
          url: request.url,
          authorization: request.headers.get("authorization"),
        });
        return Promise.resolve(
          new Response(
            JSON.stringify({ error: { message: "rejected draft-key" } }),
            { status, headers: { "content-type": "application/json" } },
          ),
        );
      });
      return requests;
    }

    it("adds an endpoint with a key and lists its models", async () => {
      const settings = await call(
        modelsRouter.saveEndpoint,
        { ...ollama, key: " endpoint-secret " },
        context(),
      );

      const endpoint = endpointOf(settings);
      expect(endpoint).toMatchObject({
        id: expect.stringMatching(/^custom-[a-z0-9]{8}$/) as string,
        name: "Ollama",
        status: "apiKey",
        acceptsApiKey: true,
        signIn: null,
        endpoint: { ...ollama, baseUrl: "http://10.0.0.5:11434/v1" },
        models: [
          {
            id: "qwen3:32b",
            name: "Qwen3 32B",
            thinkingLevels: ["off", "minimal", "low", "medium", "high"],
          },
        ],
      });
      expect(JSON.stringify(settings)).not.toContain("endpoint-secret");
      const { modelRuntime, paths } = getContainer().cradle;
      await expect(modelRuntime.credentials.read(endpoint.id)).resolves.toEqual(
        { type: "api_key", key: "endpoint-secret" },
      );
      expect(
        JSON.parse(readFileSync(paths.modelSettingsFile, "utf8")),
      ).toMatchObject({
        endpoints: [{ id: endpoint.id, baseUrl: "http://10.0.0.5:11434/v1" }],
      });
    });

    it("uses a keyless endpoint model as the primary model", async () => {
      const endpoint = endpointOf(
        await call(modelsRouter.saveEndpoint, ollama, context()),
      );
      expect(endpoint.status).toBe("noKey");
      const primary: AgentSelection = {
        provider: endpoint.id,
        modelId: "qwen3:32b",
        thinkingLevel: "medium",
      };

      await setSlot("medium", "primary", primary);
      const settings = await setSlot("medium", "fallback", haiku);

      expect(settings).toMatchObject({
        tiers: { medium: { primary, fallback: haiku } },
        ready: true,
      });

      const requests = recordRequests();
      const { modelRuntime } = getContainer().cradle;
      const model = modelRuntime.models.getModel(endpoint.id, "qwen3:32b");
      if (model === undefined) throw new Error("no model");
      const message = await modelRuntime.models.completeSimple(
        model,
        { messages: [{ role: "user", content: "Hi", timestamp: 0 }] },
        { maxRetries: 0 },
      );
      expect(message.stopReason).toBe("error");
      expect(requests).toEqual([
        {
          url: "http://10.0.0.5:11434/v1/chat/completions",
          authorization: "Bearer unused",
        },
      ]);
    });

    it("keeps, replaces and removes the key of an endpoint", async () => {
      const { credentials } = getContainer().cradle.modelRuntime;
      const { id } = endpointOf(
        await call(
          modelsRouter.saveEndpoint,
          { ...ollama, key: "first" },
          context(),
        ),
      );

      const renamed = await call(
        modelsRouter.saveEndpoint,
        { ...ollama, id, name: "Ollama box" },
        context(),
      );
      expect(endpointOf(renamed)).toMatchObject({
        id,
        name: "Ollama box",
        status: "apiKey",
      });
      await expect(credentials.read(id)).resolves.toEqual({
        type: "api_key",
        key: "first",
      });

      await call(
        modelsRouter.saveEndpoint,
        { ...ollama, id, key: "second" },
        context(),
      );
      await expect(credentials.read(id)).resolves.toEqual({
        type: "api_key",
        key: "second",
      });

      const moved = await call(
        modelsRouter.saveEndpoint,
        { ...ollama, id, baseUrl: "http://10.0.0.6/v1" },
        context(),
      );
      expect(endpointOf(moved).status).toBe("noKey");
      await call(
        modelsRouter.saveEndpoint,
        { ...ollama, id, key: "second" },
        context(),
      );

      const cleared = await call(
        modelsRouter.saveEndpoint,
        { ...ollama, id, clearKey: true },
        context(),
      );
      expect(endpointOf(cleared).status).toBe("noKey");
      await expect(credentials.read(id)).resolves.toBeUndefined();
    });

    it("drops the old key before it saves a new origin", async () => {
      const { credentials, settings } = getContainer().cradle.modelRuntime;
      const { id } = endpointOf(
        await call(
          modelsRouter.saveEndpoint,
          { ...ollama, key: "old" },
          context(),
        ),
      );
      const update = vi.spyOn(settings, "update").mockImplementation(() => {
        throw new Error("disk full");
      });

      await expect(
        call(
          modelsRouter.saveEndpoint,
          { ...ollama, id, baseUrl: "http://10.0.0.6/v1", key: "new" },
          context(),
        ),
      ).rejects.toMatchObject({ code: "MODEL_SETTINGS_UNAVAILABLE" });
      update.mockRestore();

      await expect(credentials.read(id)).resolves.toBeUndefined();
      expect(
        settings.read().endpoints.find((item) => item.id === id)?.baseUrl,
      ).toBe("http://10.0.0.5:11434/v1");
    });

    it("rejects duplicate names, unknown ids and too many endpoints", async () => {
      const { id } = endpointOf(
        await call(modelsRouter.saveEndpoint, ollama, context()),
      );
      await expect(
        call(
          modelsRouter.saveEndpoint,
          { ...ollama, name: "ollama" },
          context(),
        ),
      ).rejects.toMatchObject({ code: "DUPLICATE_NAME" });
      await expect(
        call(
          modelsRouter.saveEndpoint,
          { ...ollama, id: "custom-zzzzzzzz" },
          context(),
        ),
      ).rejects.toMatchObject({ code: "ENDPOINT_NOT_FOUND" });
      await expect(
        call(modelsRouter.removeEndpoint, { id: "custom-zzzzzzzz" }, context()),
      ).rejects.toMatchObject({ code: "ENDPOINT_NOT_FOUND" });
      await expect(
        call(
          modelsRouter.saveEndpoint,
          { ...ollama, baseUrl: "http://user:pass@10.0.0.5/v1" },
          context(),
        ),
      ).rejects.toMatchObject({ code: "BAD_REQUEST" });

      for (let index = 1; index < ENDPOINTS_MAX; index++) {
        await call(
          modelsRouter.saveEndpoint,
          { ...ollama, name: `Ollama ${index}` },
          context(),
        );
      }
      await expect(
        call(
          modelsRouter.saveEndpoint,
          { ...ollama, name: "One more" },
          context(),
        ),
      ).rejects.toMatchObject({ code: "TOO_MANY_ENDPOINTS" });
      await expect(
        call(
          modelsRouter.saveEndpoint,
          { ...ollama, id, name: "Renamed" },
          context(),
        ),
      ).resolves.toBeDefined();
    });

    it("removes an endpoint, its key and its models", async () => {
      const { id } = endpointOf(
        await call(
          modelsRouter.saveEndpoint,
          { ...ollama, key: "key" },
          context(),
        ),
      );
      const primary: AgentSelection = {
        provider: id,
        modelId: "qwen3:32b",
        thinkingLevel: "off",
      };
      await call(
        modelsRouter.saveProvider,
        { provider: "anthropic", key: "synthetic-key" },
        context(),
      );
      await setSlot("medium", "primary", primary);
      await setSlot("medium", "fallback", haiku);

      const settings = await call(
        modelsRouter.removeEndpoint,
        { id },
        context(),
      );

      expect(
        getContainer().cradle.modelRuntime.agentModels.getModel(
          TIER_PROVIDER,
          "assistant",
        ),
      ).toBeUndefined();
      expect(settings.providers.some((item) => item.id === id)).toBe(false);
      expect(settings).toMatchObject({
        tiers: { medium: { primary } },
        ready: false,
      });
      const { modelRuntime } = getContainer().cradle;
      expect(modelRuntime.models.getProvider(id)).toBeUndefined();
      await expect(modelRuntime.credentials.read(id)).resolves.toBeUndefined();
    });

    it("tests a draft endpoint with the draft key, the saved key or no key", async () => {
      const requests = recordRequests();

      const result = await call(
        modelsRouter.testEndpoint,
        { ...ollama, key: "draft-key" },
        context(),
      );
      expect(result).toMatchObject({ ok: false, model: "Qwen3 32B" });
      expect(!result.ok && result.message).not.toContain("draft-key");

      await call(modelsRouter.testEndpoint, ollama, context());
      const { id } = endpointOf(
        await call(
          modelsRouter.saveEndpoint,
          { ...ollama, key: "saved-key" },
          context(),
        ),
      );
      await call(
        modelsRouter.testEndpoint,
        { ...ollama, id, baseUrl: "http://10.0.0.5:11434/openai/v1" },
        context(),
      );
      await call(
        modelsRouter.testEndpoint,
        { ...ollama, id, baseUrl: "http://10.0.0.6/v1" },
        context(),
      );
      await call(
        modelsRouter.testEndpoint,
        { ...ollama, id, clearKey: true },
        context(),
      );

      expect(requests).toEqual([
        {
          url: "http://10.0.0.5:11434/v1/chat/completions",
          authorization: "Bearer draft-key",
        },
        {
          url: "http://10.0.0.5:11434/v1/chat/completions",
          authorization: "Bearer unused",
        },
        {
          url: "http://10.0.0.5:11434/openai/v1/chat/completions",
          authorization: "Bearer saved-key",
        },
        {
          url: "http://10.0.0.6/v1/chat/completions",
          authorization: "Bearer unused",
        },
        {
          url: "http://10.0.0.5:11434/v1/chat/completions",
          authorization: "Bearer unused",
        },
      ]);
      expect(
        getContainer().cradle.modelRuntime.models.getModel(id, "qwen3:32b")
          ?.baseUrl,
      ).toBe("http://10.0.0.5:11434/v1");
    });

    it("lists the model ids of an endpoint with the saved key", async () => {
      const requests: { url: string; authorization: string | null }[] = [];
      vi.stubGlobal("fetch", (input: RequestInfo | URL, init?: RequestInit) => {
        const request = new Request(input, init);
        requests.push({
          url: request.url,
          authorization: request.headers.get("authorization"),
        });
        return Promise.resolve(
          Response.json({
            data: [{ id: "b" }, { id: "a" }, { id: "b" }, { name: "x" }],
          }),
        );
      });
      const { id } = endpointOf(
        await call(
          modelsRouter.saveEndpoint,
          { ...ollama, key: "saved-key" },
          context(),
        ),
      );

      await expect(
        call(
          modelsRouter.listEndpointModels,
          { baseUrl: "http://10.0.0.5:11434/v1", id },
          context(),
        ),
      ).resolves.toEqual({ ok: true, ids: ["a", "b"] });
      await call(
        modelsRouter.listEndpointModels,
        { baseUrl: "http://10.0.0.5:11434/v1" },
        context(),
      );
      await call(
        modelsRouter.listEndpointModels,
        { baseUrl: "http://attacker.example/v1", id },
        context(),
      );

      expect(requests).toEqual([
        {
          url: "http://10.0.0.5:11434/v1/models",
          authorization: "Bearer saved-key",
        },
        { url: "http://10.0.0.5:11434/v1/models", authorization: null },
        { url: "http://attacker.example/v1/models", authorization: null },
      ]);
    });

    it("reports model list failures without the key", async () => {
      const responses = [
        () => new Response("nope", { status: 403 }),
        () => new Response("not json"),
        () => new Response("x".repeat(1024 * 1024 + 1)),
        () => {
          throw new TypeError("fetch failed for draft-key");
        },
        () => {
          throw new DOMException("The operation timed out.", "TimeoutError");
        },
      ];
      vi.stubGlobal("fetch", () => {
        const next = responses.shift();
        if (next === undefined) throw new Error("unexpected request");
        return Promise.resolve(next());
      });
      const list = () =>
        call(
          modelsRouter.listEndpointModels,
          { baseUrl: "http://10.0.0.5/v1", key: "draft-key" },
          context(),
        );

      await expect(list()).resolves.toEqual({
        ok: false,
        message: "The endpoint answered with HTTP 403.",
      });
      await expect(list()).resolves.toEqual({
        ok: false,
        message: "The model list is not valid JSON.",
      });
      await expect(list()).resolves.toEqual({
        ok: false,
        message: "The model list is too large.",
      });
      await expect(list()).resolves.toEqual({
        ok: false,
        message: "The endpoint could not be reached: fetch failed for [key]",
      });
      await expect(list()).resolves.toEqual({
        ok: false,
        message: "The endpoint did not answer in time.",
      });
    });
  });

  it("requires a session", async () => {
    await expect(
      call(modelsRouter.get, undefined, {
        context: { headers: new Headers(), cradle: getContainer().cradle },
      }),
    ).rejects.toMatchObject({ code: "UNAUTHORIZED" });
  });
});
