import { readFileSync, rmSync, writeFileSync } from "node:fs";

import type { Api, Model } from "@earendil-works/pi-ai";
import { getBuiltinModels } from "@earendil-works/pi-ai/providers/all";
import { call } from "@orpc/server";
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vite-plus/test";

import type {
  AgentSelection,
  ModelProviderId,
  ModelChoice,
  TierSlotRole,
} from "@/definitions/models.defn";
import { modelsRouter } from "@/server/endpoints/models.router";
import { ModelCatalogs } from "@/server/models/ModelCatalogs";
import { DEFAULT_PROVIDER_OPTIONS } from "@/server/models/ModelSettingsStore";
import { TIER_PROVIDER } from "@/server/models/tiers";
import { createFakeClaude } from "@/server/testFakeClaude";
import { useTestDependencies } from "@/server/testUtils";

const TOKEN = "sk-ant-oat01-synthetic";
const EFFORTS = ["low", "medium", "high", "xhigh", "max"];

const claude = createFakeClaude();

function listed(
  value: string,
  resolvedModel: string,
  efforts: string[] = EFFORTS,
) {
  return {
    value,
    resolvedModel,
    displayName: `Listed ${resolvedModel}`,
    description: "Synthetic",
    supportsEffort: true,
    supportedEffortLevels: efforts,
    supportsAdaptiveThinking: true,
  };
}

function row(
  provider: "anthropic" | "openai",
  id: string,
  change: Partial<Model<Api>> = {},
) {
  const models: readonly Model<Api>[] = getBuiltinModels(provider);
  return { ...models[0], id, name: `Name of ${id}`, ...change };
}

const opus: AgentSelection = {
  provider: "claude-code",
  modelId: "claude-opus-5-5",
  thinkingLevel: "high",
};
const fallback: AgentSelection = {
  provider: "claude-code",
  modelId: "claude-sonnet-5-5",
  thinkingLevel: "low",
};

describe("modelsRouter.refreshCatalog", () => {
  const { getContainer, signedInHeaders } = useTestDependencies({
    claudeCommand: claude.command,
  });
  const lists = new Map<string, () => Response | Promise<Response>>();
  const fetch = vi.fn<typeof globalThis.fetch>();

  beforeEach(() => {
    fetch.mockImplementation(async (input) => {
      const url = new URL(input instanceof Request ? input.url : input);
      const answer = lists.get(url.pathname.split("/").at(-1) ?? "");
      return answer === undefined
        ? new Response("no", { status: 503 })
        : answer();
    });
    vi.stubGlobal("fetch", fetch);
  });

  afterEach(async () => {
    vi.unstubAllGlobals();
    fetch.mockReset();
    lists.clear();
    const { modelRuntime, paths } = getContainer().cradle;
    for (const { providerId } of await modelRuntime.credentials.list()) {
      await modelRuntime.credentials.delete(providerId);
      modelRuntime.catalogs.remove(providerId as ModelProviderId);
    }
    modelRuntime.settings.update(() => ({
      tiers: {},
      endpoints: [],
      providers: DEFAULT_PROVIDER_OPTIONS,
    }));
    modelRuntime.fallback.clear();
    rmSync(paths.modelCatalogFile, { force: true });
  });

  function context() {
    return {
      context: { headers: signedInHeaders(), cradle: getContainer().cradle },
    };
  }

  function get() {
    return call(modelsRouter.get, undefined, context());
  }

  function start() {
    return call(modelsRouter.refreshCatalog, undefined, context());
  }

  async function refresh() {
    await start();
    await vi.waitFor(
      async () => {
        expect((await get()).catalogRefresh.running).toBe(false);
      },
      { timeout: 10_000 },
    );
    return get();
  }

  function setSlot(
    tier: ModelChoice,
    role: TierSlotRole,
    selection: AgentSelection,
  ) {
    return call(modelsRouter.setTierSlot, { tier, role, selection }, context());
  }

  function saveKey(provider: ModelProviderId) {
    return getContainer().cradle.modelRuntime.credentials.modify(provider, () =>
      Promise.resolve({ type: "api_key", key: "synthetic-key" }),
    );
  }

  function signIn(access = TOKEN, expires = Date.now() + 3_600_000) {
    return getContainer().cradle.modelRuntime.credentials.modify(
      "claude-code",
      () =>
        Promise.resolve({ type: "oauth", access, refresh: "refresh", expires }),
    );
  }

  async function provider(id: ModelProviderId) {
    const found = (await get()).providers.find((item) => item.id === id);
    if (found?.catalog == null) throw new Error("catalog missing");
    return { ...found, catalog: found.catalog };
  }

  async function modelIds(id: ModelProviderId) {
    return (await provider(id)).models.map((model) => model.id);
  }

  async function statusOf(selection: AgentSelection) {
    return (await get()).selections.find(
      (item) => item.selection.modelId === selection.modelId,
    );
  }

  function ask(tier: ModelChoice = "medium") {
    const { agentModels } = getContainer().cradle.modelRuntime;
    const model = agentModels.getModel(TIER_PROVIDER, tier);
    if (model === undefined) throw new Error("tier has no model");
    return agentModels.completeSimple(
      model,
      { messages: [{ role: "user", content: "Hi", timestamp: 0 }] },
      { maxRetries: 0 },
    );
  }

  function requestedModels() {
    return claude.calls().map(({ args }) => args[args.indexOf("--model") + 1]);
  }

  it.each(["gpt-4.1", "gpt-new"])(
    "answers on the assistant backup after deleting the provider of %s",
    async (modelId) => {
      await saveKey("openai");
      lists.set("openai", () => Response.json([row("openai", "gpt-new")]));
      await refresh();
      await signIn();
      await setSlot("assistant", "primary", {
        provider: "openai",
        modelId,
        thinkingLevel: "off",
      });
      await setSlot("assistant", "fallback", fallback);
      await call(
        modelsRouter.removeProvider,
        { provider: "openai" },
        context(),
      );
      expect((await get()).ready).toBe(true);
      await expect(
        call(modelsRouter.status, undefined, context()),
      ).resolves.toEqual({ ready: true });
      expect((await ask("assistant")).stopReason).toBe("stop");
      expect(requestedModels().at(-1)).toBe(fallback.modelId);
      expect((await get()).fallbackActive.map(({ tier }) => tier)).toEqual([
        "assistant",
      ]);
      await call(
        modelsRouter.removeProvider,
        { provider: "claude-code" },
        context(),
      );
      expect(await get()).toMatchObject({ ready: false, fallbackActive: [] });
    },
  );

  it("adds new models, keeps bundled ones and names what was added", async () => {
    await saveKey("openai");
    const before = await modelIds("openai");
    lists.set("openai", () => Response.json([row("openai", "gpt-new")]));

    await refresh();

    expect(new Set(await modelIds("openai"))).toEqual(
      new Set([...before, "gpt-new"]),
    );
    expect((await provider("openai")).catalog).toMatchObject({
      added: { count: 1, names: ["Name of gpt-new"] },
      failure: null,
      empty: false,
    });

    await refresh();
    expect((await provider("openai")).catalog.added.count).toBe(0);
  });

  it("refreshes each configured provider on its own and joins a run", async () => {
    await saveKey("openai");
    await saveKey("anthropic");
    let release = () => {};
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    lists.set("openai", async () => {
      await held;
      return Response.json([row("openai", "gpt-new")]);
    });

    const first = await start();
    expect(first.catalogRefresh).toMatchObject({ running: true, total: 2 });
    await vi.waitFor(async () => {
      expect((await get()).catalogRefresh.checked).toBe(1);
    });
    await start();
    release();
    await vi.waitFor(async () => {
      expect((await get()).catalogRefresh.running).toBe(false);
    });

    expect(fetch).toHaveBeenCalledTimes(2);
    expect((await provider("openai")).catalog.failure).toBeNull();
    expect((await provider("anthropic")).catalog).toMatchObject({
      checkedAt: null,
      failure: { type: "failed" },
    });
    expect((await provider("groq")).catalog.failure).toBeNull();
  });

  it("keeps the catalog and its check time after a failure and a restart", async () => {
    await saveKey("openai");
    lists.set("openai", () => Response.json([row("openai", "gpt-new")]));
    await refresh();
    const { checkedAt } = (await provider("openai")).catalog;
    lists.delete("openai");
    await refresh();

    expect(await modelIds("openai")).toContain("gpt-new");
    expect((await provider("openai")).catalog).toMatchObject({
      checkedAt,
      failure: { type: "failed" },
    });
    const { paths, modelRuntime } = getContainer().cradle;
    const restarted = new ModelCatalogs(
      paths.modelCatalogFile,
      modelRuntime.claude,
    );
    expect(restarted.offered("openai").map((model) => model.id)).toContain(
      "gpt-new",
    );
    expect(restarted.dto("openai", false).checkedAt).toBe(checkedAt);
  });

  it("keeps a selected model that the list drops, without offering it", async () => {
    const selected: AgentSelection = {
      provider: "openai",
      modelId: "gpt-new",
      thinkingLevel: "off",
    };
    await saveKey("openai");
    lists.set("openai", () => Response.json([row("openai", "gpt-new")]));
    await refresh();
    await setSlot("medium", "primary", selected);
    lists.set("openai", () => Response.json([]));
    const settings = await refresh();

    expect(settings.tiers.medium?.primary).toEqual(selected);
    expect(settings.ready).toBe(true);
    expect((await provider("openai")).catalog).toMatchObject({
      empty: true,
      failure: null,
    });
    expect(await modelIds("openai")).not.toContain("gpt-new");
    expect(await statusOf(selected)).toMatchObject({
      modelName: "Name of gpt-new",
      issue: { state: "kept", reason: "unlisted" },
    });
    expect(
      getContainer().cradle.modelRuntime.agentModels.getModel(
        TIER_PROVIDER,
        "medium",
      )?.name,
    ).toBe("Name of gpt-new");
    await expect(setSlot("large", "primary", selected)).rejects.toMatchObject({
      code: "MODEL_NOT_FOUND",
    });
  });

  it("does not report a skipped model as removed", async () => {
    const selected: AgentSelection = {
      provider: "openai",
      modelId: "gpt-new",
      thinkingLevel: "off",
    };
    await saveKey("openai");
    lists.set("openai", () => Response.json([row("openai", "gpt-new")]));
    await refresh();
    await setSlot("medium", "primary", selected);
    lists.set("openai", () =>
      Response.json([
        row("openai", "gpt-other"),
        row("openai", "gpt-new", { api: "other" }),
      ]),
    );
    await refresh();

    expect(await statusOf(selected)).toMatchObject({ issue: null });
    expect((await provider("openai")).catalog.skipped).toEqual({
      count: 1,
      names: ["Name of gpt-new"],
    });
  });

  it("keeps a selected thinking level that the list drops", async () => {
    const selected: AgentSelection = {
      provider: "openai",
      modelId: "gpt-new",
      thinkingLevel: "low",
    };
    await saveKey("openai");
    const reasoning = { reasoning: true, thinkingLevelMap: {} };
    lists.set("openai", () =>
      Response.json([row("openai", "gpt-new", reasoning)]),
    );
    await refresh();
    await setSlot("medium", "primary", selected);
    lists.set("openai", () =>
      Response.json([
        row("openai", "gpt-new", {
          reasoning: true,
          thinkingLevelMap: { low: null },
        }),
      ]),
    );
    await refresh();

    expect(await statusOf(selected)).toMatchObject({
      issue: { state: "kept", reason: "levelRemoved" },
    });
  });

  it("offers the models of the CLI with metadata from the public list", async () => {
    await signIn();
    claude.listModels([
      listed("opus", "claude-opus-9-9"),
      listed("unknown", "claude-unknown-1"),
    ]);
    lists.set("anthropic", () =>
      Response.json([
        row("anthropic", "claude-opus-9-9", { contextWindow: 654_321 }),
      ]),
    );
    const calls = claude.calls().length;
    await refresh();

    expect(await modelIds("claude-code")).toEqual(["claude-opus-9-9"]);
    expect((await provider("claude-code")).catalog).toMatchObject({
      added: { count: 1, names: ["Name of claude-opus-9-9"] },
      incomplete: { count: 1, names: ["Listed claude-unknown-1"] },
    });
    expect(claude.calls()).toHaveLength(calls);
    expect(JSON.stringify(fetch.mock.calls)).not.toContain(TOKEN);
    expect(JSON.stringify(fetch.mock.calls)).not.toContain("claude-opus-9-9");
  });

  it("never runs the new model of a moved alias", async () => {
    await signIn();
    await setSlot("medium", "primary", opus);
    claude.listModels([
      listed("opus", "claude-opus-5-6"),
      listed("sonnet", "claude-sonnet-5-5"),
    ]);
    lists.set("anthropic", () =>
      Response.json([row("anthropic", "claude-opus-5-6")]),
    );
    const settings = await refresh();

    expect(settings.tiers.medium?.primary).toEqual(opus);
    expect(settings.ready).toBe(false);
    expect(await statusOf(opus)).toEqual({
      selection: opus,
      modelName: "Claude Opus 5.5",
      available: true,
      issue: {
        state: "blocked",
        reason: "aliasMoved",
        alias: "opus",
        newModel: "Name of claude-opus-5-6",
      },
    });
    const calls = claude.calls().length;
    expect(await ask()).toMatchObject({
      stopReason: "error",
      errorMessage: expect.stringContaining("now means") as string,
    });
    expect(claude.calls()).toHaveLength(calls);

    await setSlot("medium", "fallback", fallback);
    expect((await get()).ready).toBe(true);
    expect((await ask()).stopReason).toBe("stop");
    expect(requestedModels().at(-1)).toBe("claude-sonnet-5-5");
  });

  it("stays on the original model while the CLI lists it", async () => {
    await signIn();
    await setSlot("medium", "primary", opus);
    claude.listModels([
      listed("opus", "claude-opus-5-6"),
      listed("claude-opus-5-5", "claude-opus-5-5"),
    ]);
    await refresh();

    expect(await statusOf(opus)).toMatchObject({ issue: null });
    expect((await ask()).stopReason).toBe("stop");
    expect(requestedModels().at(-1)).toBe("claude-opus-5-5");
  });

  it("blocks an unlisted alias and a removed Claude thinking level", async () => {
    await signIn();
    await setSlot("medium", "primary", opus);
    await setSlot("medium", "fallback", fallback);
    claude.listModels([listed("sonnet", "claude-sonnet-5-5", ["high"])]);
    await refresh();

    expect(await statusOf(opus)).toMatchObject({
      issue: { state: "blocked", reason: "aliasUnlisted", alias: "opus" },
    });
    expect(await statusOf(fallback)).toMatchObject({
      issue: { state: "blocked", reason: "levelRemoved" },
    });
    expect((await get()).ready).toBe(false);
  });

  it("keeps the other Claude models when one row is unusual", async () => {
    await signIn();
    claude.listModels([
      listed("opus", "claude-opus-5-5"),
      { ...listed("vendor/claude-x:1", "x"), resolvedModel: null },
      { ...listed("sonnet", "claude-sonnet-5-5"), displayName: "" },
      { value: 7 },
    ]);
    await refresh();

    expect(await modelIds("claude-code")).toEqual([
      "claude-opus-5-5",
      "claude-sonnet-5-5",
    ]);
    expect((await provider("claude-code")).catalog.incomplete.names).toEqual([
      "Listed x",
    ]);
  });

  it("keeps a selected Claude model whose row cannot be read", async () => {
    await signIn();
    await setSlot("medium", "primary", opus);
    claude.listModels([
      { ...listed("opus", "claude-opus-5-5"), supportsEffort: null },
      listed("sonnet", "claude-sonnet-5-5"),
    ]);
    await refresh();

    expect(await statusOf(opus)).toMatchObject({ issue: null });
    expect((await provider("claude-code")).catalog.skipped.names).toEqual([
      "Listed claude-opus-5-5",
    ]);
    expect((await ask()).stopReason).toBe("stop");
    expect(requestedModels().at(-1)).toBe("claude-opus-5-5");

    claude.listModels([
      { ...listed("opus", "claude-opus-5-6"), supportsEffort: null },
      listed("sonnet", "claude-sonnet-5-5"),
    ]);
    await refresh();
    expect(await statusOf(opus)).toMatchObject({
      issue: { state: "blocked", reason: "aliasMoved" },
    });
  });

  it.each([
    ["an invalid name", { value: "opus (new)" }],
    ["no exact model", { resolvedModel: null }],
    ["no exact model and invalid", { resolvedModel: null, supportsEffort: 1 }],
  ])(
    "keeps a selected Claude model whose row has %s",
    async (_case, change) => {
      await signIn();
      await setSlot("medium", "primary", opus);
      claude.listModels([
        { ...listed("opus", "claude-opus-5-5"), ...change },
        listed("sonnet", "claude-sonnet-5-5"),
      ]);
      await refresh();

      expect(await statusOf(opus)).toMatchObject({ issue: null });
      expect((await ask()).stopReason).toBe("stop");
      expect(requestedModels().at(-1)).toBe("claude-opus-5-5");
    },
  );

  it("does not call a Claude model skipped while another row offers it", async () => {
    await signIn();
    claude.listModels([
      { ...listed("default", "claude-opus-5-5"), supportsEffort: null },
      listed("opus", "claude-opus-5-5"),
    ]);
    await refresh();

    expect(await modelIds("claude-code")).toEqual(["claude-opus-5-5"]);
    expect((await provider("claude-code")).catalog.skipped.count).toBe(0);
  });

  it("accepts a repeated Claude row and skips conflicting ones", async () => {
    await signIn();
    claude.listModels([
      listed("sonnet", "claude-sonnet-5-5"),
      listed("sonnet", "claude-sonnet-5-5"),
      listed("opus", "claude-opus-5-5"),
      listed("opus", "claude-opus-5-6"),
    ]);
    await refresh();

    expect(await modelIds("claude-code")).toEqual(["claude-sonnet-5-5"]);
    expect((await provider("claude-code")).catalog.skipped.count).toBe(2);
  });

  it("ends the cooldown when the fallback becomes blocked", async () => {
    await signIn();
    await setSlot("medium", "primary", opus);
    await setSlot("medium", "fallback", fallback);
    claude.listModels([listed("sonnet", "claude-sonnet-5-5")]);
    await refresh();
    await ask();
    expect((await get()).fallbackActive).toHaveLength(1);

    claude.listModels([listed("haiku", "claude-haiku-5-5")]);
    await refresh();
    expect((await get()).fallbackActive).toEqual([]);
  });

  it("reads Claude prices from a row the API client cannot run", async () => {
    await signIn();
    claude.listModels([listed("opus", "claude-opus-9-9")]);
    lists.set("anthropic", () =>
      Response.json([
        { ...row("anthropic", "claude-opus-9-9"), compat: { future: true } },
      ]),
    );
    await refresh();

    expect(await modelIds("claude-code")).toEqual(["claude-opus-9-9"]);
  });

  it("keeps running a selected Claude model that loses its metadata", async () => {
    const selected = { ...opus, modelId: "claude-opus-9-9" };
    await signIn();
    claude.listModels([listed("opus", "claude-opus-9-9")]);
    lists.set("anthropic", () =>
      Response.json([row("anthropic", "claude-opus-9-9")]),
    );
    await refresh();
    await setSlot("medium", "primary", selected);
    lists.set("anthropic", () => Response.json([]));
    await refresh();

    expect(await modelIds("claude-code")).toEqual([]);
    expect(await statusOf(selected)).toMatchObject({ issue: null });
    expect((await ask()).stopReason).toBe("stop");
    expect(requestedModels().at(-1)).toBe("claude-opus-9-9");
  });

  it("returns to a primary that is no longer blocked", async () => {
    await signIn();
    await setSlot("medium", "primary", opus);
    await setSlot("medium", "fallback", fallback);
    claude.listModels([listed("sonnet", "claude-sonnet-5-5")]);
    await refresh();
    await ask();
    expect((await get()).fallbackActive).toHaveLength(1);

    claude.listModels([
      listed("opus", "claude-opus-5-5"),
      listed("sonnet", "claude-sonnet-5-5"),
    ]);
    await refresh();
    expect((await get()).fallbackActive).toEqual([]);
    await ask();
    expect(requestedModels().at(-1)).toBe("claude-opus-5-5");
  });

  it("prefers the bundled models after an app update and checks saved ones", async () => {
    await saveKey("openai");
    const [bundled] = getBuiltinModels("openai");
    if (bundled === undefined) throw new Error("no bundled model");
    lists.set("openai", () =>
      Response.json([
        row("openai", bundled.id),
        row("openai", "gpt-new"),
        row("openai", "gpt-moved"),
      ]),
    );
    await refresh();
    const { paths, modelRuntime } = getContainer().cradle;
    const reload = () =>
      new Map(
        new ModelCatalogs(paths.modelCatalogFile, modelRuntime.claude)
          .offered("openai")
          .map((model) => [model.id, model.name]),
      );
    expect(reload().get(bundled.id)).toBe(`Name of ${bundled.id}`);

    const file = JSON.parse(readFileSync(paths.modelCatalogFile, "utf8")) as {
      providers: {
        openai: {
          snapshot: {
            clientVersion: string;
            models: { id: string; baseUrl: string }[];
          };
        };
      };
    };
    const { snapshot } = file.providers.openai;
    snapshot.clientVersion = "0.0.1";
    for (const model of snapshot.models) {
      if (model.id === "gpt-moved") model.baseUrl = "https://example.com";
    }
    writeFileSync(paths.modelCatalogFile, JSON.stringify(file));

    const updated = reload();
    expect(updated.get(bundled.id)).toBe(bundled.name);
    expect(updated.get("gpt-new")).toBe("Name of gpt-new");
    expect(updated.has("gpt-moved")).toBe(false);
  });

  it("keeps the Claude catalog for a new sign-in and deletes it with the provider", async () => {
    await signIn();
    claude.listModels([listed("claude-opus-9-9", "claude-opus-9-9")]);
    lists.set("anthropic", () =>
      Response.json([row("anthropic", "claude-opus-9-9")]),
    );
    await refresh();
    await signIn("sk-ant-oat01-second");
    expect(await modelIds("claude-code")).toEqual(["claude-opus-9-9"]);

    await call(
      modelsRouter.removeProvider,
      { provider: "claude-code" },
      context(),
    );
    expect(await modelIds("claude-code")).toContain("claude-opus-5-5");
    expect((await provider("claude-code")).catalog.checkedAt).toBeNull();
  });

  it("discards a refresh that finishes after the sign-in changed", async () => {
    await signIn();
    claude.listModels([listed("claude-opus-9-9", "claude-opus-9-9")]);
    lists.set("anthropic", async () => {
      await signIn("sk-ant-oat01-second");
      return Response.json([row("anthropic", "claude-opus-9-9")]);
    });
    await refresh();

    expect(await modelIds("claude-code")).not.toContain("claude-opus-9-9");
    expect((await provider("claude-code")).catalog).toMatchObject({
      checkedAt: null,
      failure: { type: "signInChanged" },
    });
  });

  it("does not save a catalog for a provider removed during the refresh", async () => {
    await saveKey("openai");
    lists.set("openai", async () => {
      await call(
        modelsRouter.removeProvider,
        { provider: "openai" },
        context(),
      );
      return Response.json([row("openai", "gpt-new")]);
    });
    await refresh();

    expect((await provider("openai")).catalog).toMatchObject({
      checkedAt: null,
      failure: null,
    });
  });

  it("reports an empty CLI list as failed and a rejected sign-in as signed out", async () => {
    await signIn();
    claude.listModels([]);
    await refresh();
    expect((await provider("claude-code")).catalog.failure?.type).toBe(
      "failed",
    );

    await signIn(TOKEN, 0);
    fetch.mockResolvedValue(new Response("invalid_grant", { status: 400 }));
    await refresh();
    expect((await provider("claude-code")).catalog.failure?.type).toBe(
      "signIn",
    );
  });
});

describe("modelsRouter.refreshCatalog without the CLI", () => {
  const { getContainer, signedInHeaders } = useTestDependencies();

  it("reports the missing CLI", async () => {
    const { modelRuntime } = getContainer().cradle;
    await modelRuntime.credentials.modify("claude-code", () =>
      Promise.resolve({
        type: "oauth",
        access: TOKEN,
        refresh: "refresh",
        expires: Date.now() + 3_600_000,
      }),
    );
    const context = {
      context: { headers: signedInHeaders(), cradle: getContainer().cradle },
    };
    await call(modelsRouter.refreshCatalog, undefined, context);
    await vi.waitFor(async () => {
      const settings = await call(modelsRouter.get, undefined, context);
      expect(
        settings.providers.find((item) => item.id === "claude-code")?.catalog
          ?.failure?.type,
      ).toBe("missingCli");
    });
  });
});
