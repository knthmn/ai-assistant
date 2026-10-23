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

import type {
  AgentSelection,
  ModelSettingsDto,
} from "@/definitions/models.defn";
import type { AgentHarness, AgentModel } from "@/server/agent/agentHarness";
import { modelsRouter } from "@/server/endpoints/models.router";
import { DEFAULT_PROVIDER_OPTIONS } from "@/server/models/ModelSettingsStore";
import { agentStateStub, useTestDependencies } from "@/server/testUtils";

const configured: AgentModel[] = [];

const agent = (): AgentHarness => ({
  start: () => Promise.resolve(),
  submit: () => Promise.resolve({ status: "done" }),
  enqueue: () => Promise.resolve(),
  configureModel: (selection) => {
    configured.push(selection);
    return Promise.resolve();
  },
  ...agentStateStub(),
  close: () => Promise.resolve(),
});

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
  const { getContainer, signedInHeaders } = useTestDependencies({ agent });

  afterEach(async () => {
    vi.unstubAllGlobals();
    const { paths, modelRuntime } = getContainer().cradle;
    for (const { providerId } of await modelRuntime.credentials.list()) {
      await modelRuntime.credentials.delete(providerId);
    }
    modelRuntime.settings.update(() => ({
      providers: DEFAULT_PROVIDER_OPTIONS,
    }));
    rmSync(paths.modelSettingsFile, { force: true });
    modelRuntime.fallback.clear();
    configured.length = 0;
  });

  function context() {
    return {
      context: { headers: signedInHeaders(), cradle: getContainer().cradle },
    };
  }

  function statusOf(settings: ModelSettingsDto, id: string) {
    return settings.providers.find((provider) => provider.id === id)?.status;
  }

  it("starts with no models and the privacy defaults", async () => {
    const settings = await call(modelsRouter.get, undefined, context());

    expect(settings).toMatchObject({
      primary: null,
      fallback: null,
      ready: false,
      fallbackActive: null,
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

  it("sets the primary and fallback models and configures the agent", async () => {
    await call(
      modelsRouter.saveProvider,
      { provider: "anthropic", key: "key" },
      context(),
    );

    const settings = await call(
      modelsRouter.setModels,
      { primary: haiku, fallback: gpt },
      context(),
    );

    expect(settings).toMatchObject({
      primary: haiku,
      fallback: gpt,
      ready: true,
    });
    expect(configured).toEqual([haiku]);
    const { modelSettingsFile } = getContainer().cradle.paths;
    expect(JSON.parse(readFileSync(modelSettingsFile, "utf8"))).toMatchObject({
      primary: haiku,
      fallback: gpt,
    });

    const cleared = await call(
      modelsRouter.setModels,
      { primary: haiku, fallback: null },
      context(),
    );
    expect(cleared.fallback).toBeNull();
  });

  it("is not ready when the primary provider has no credential", async () => {
    await call(
      modelsRouter.setModels,
      { primary: gpt, fallback: null },
      context(),
    );

    await expect(
      call(modelsRouter.status, undefined, context()),
    ).resolves.toEqual({ ready: false });
  });

  it("rejects unknown models, unsupported levels and a duplicate fallback", async () => {
    await expect(
      call(
        modelsRouter.setModels,
        { primary: { ...haiku, modelId: "missing" }, fallback: null },
        context(),
      ),
    ).rejects.toMatchObject({ code: "MODEL_NOT_FOUND" });
    await expect(
      call(
        modelsRouter.setModels,
        { primary: haiku, fallback: { ...gpt, thinkingLevel: "high" } },
        context(),
      ),
    ).rejects.toMatchObject({ code: "UNSUPPORTED_THINKING_LEVEL" });
    await expect(
      call(
        modelsRouter.setModels,
        { primary: haiku, fallback: { ...haiku, thinkingLevel: "off" } },
        context(),
      ),
    ).rejects.toMatchObject({ code: "SAME_FALLBACK" });
    expect(configured).toEqual([]);
  });

  it("tests a draft key against the primary model with the draft options", async () => {
    await call(
      modelsRouter.setModels,
      { primary: haiku, fallback: null },
      context(),
    );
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

  it("requires a session", async () => {
    await expect(
      call(modelsRouter.get, undefined, {
        context: { headers: new Headers(), cradle: getContainer().cradle },
      }),
    ).rejects.toMatchObject({ code: "UNAUTHORIZED" });
  });
});
