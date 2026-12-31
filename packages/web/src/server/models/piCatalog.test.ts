import { type Api, getClientVersion, type Model } from "@earendil-works/pi-ai";
import { getBuiltinModels } from "@earendil-works/pi-ai/providers/all";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import type { ModelProviderId } from "@/definitions/models.defn";
import {
  fetchPiCatalog,
  PI_CATALOG_MAX_BYTES,
  PiCatalogUnsupportedError,
  readCatalogRows,
} from "@/server/models/piCatalog";

function bundledOf(
  provider: Exclude<ModelProviderId, "claude-code">,
): readonly Model<Api>[] {
  return getBuiltinModels(provider);
}

function rowOf(
  provider: Exclude<ModelProviderId, "claude-code">,
  change: Record<string, unknown> = {},
) {
  return { ...bundledOf(provider)[0], ...change };
}

function read(
  provider: Exclude<ModelProviderId, "claude-code">,
  rows: unknown[],
) {
  const { models, skipped } = readCatalogRows(
    rows,
    provider,
    bundledOf(provider),
  );
  return { models: models.map((model) => model.id), skipped };
}

describe("readCatalogRows", () => {
  it("skips an incompatible model and keeps the others", () => {
    expect(
      read("anthropic", [
        rowOf("anthropic", { id: "claude-new", name: "Claude New" }),
        rowOf("anthropic", { id: "claude-api", name: "New API", api: "other" }),
        rowOf("anthropic", {
          id: "claude-host",
          name: "New Host",
          baseUrl: "https://example.com",
        }),
        rowOf("anthropic", { id: "claude-extra", name: "Extra", extra: 1 }),
      ]),
    ).toEqual({
      models: ["claude-new"],
      skipped: [
        { id: "claude-api", name: "New API" },
        { id: "claude-host", name: "New Host" },
        { id: "claude-extra", name: "Extra" },
      ],
    });
  });

  it.each([
    ["openrouter", "~vendor/model-1:free"],
    ["groq", "vendor/model-1"],
    ["together", "Vendor/Model-1"],
    ["fireworks", "accounts/fireworks/models/model-1"],
  ] as const)("accepts the model IDs of %s", (provider, id) => {
    expect(read(provider, [rowOf(provider, { id })]).models).toEqual([id]);
  });

  it("accepts Google settings that match how the installed client behaves", () => {
    const compat = {
      thinkingConfig: "level",
      requiresToolCallId: true,
      supportsStrictMode: true,
    };
    expect(
      read("google", [
        rowOf("google", {
          id: "gemini-4-new",
          name: "Gemini 4 New",
          compat,
        }),
        rowOf("google", {
          id: "gemini-unversioned",
          name: "Gemini Unversioned",
          compat,
        }),
      ]),
    ).toEqual({
      models: ["gemini-4-new"],
      skipped: [{ id: "gemini-unversioned", name: "Gemini Unversioned" }],
    });
  });

  it.each([
    ["accepts", { low: "LOW", medium: "MEDIUM" }, ["gemini-4-new"]],
    ["skips", { max: "max" }, []],
    ["skips", { low: "none" }, []],
  ] as const)(
    "%s Google thinking levels %j as the installed client does",
    (_verb, thinkingLevelMap, models) => {
      expect(
        read("google", [
          rowOf("google"),
          rowOf("google", {
            id: "gemini-4-new",
            reasoning: true,
            thinkingLevelMap,
            samplingParams: { topP: 0.9 },
          }),
        ]).models.slice(1),
      ).toEqual(models);
    },
  );

  it("ignores image and classifier models and accepts an empty list", () => {
    expect(read("openai", [])).toEqual({ models: [], skipped: [] });
    expect(
      read("openai", [rowOf("openai", { type: "image", id: "gpt-image" })]),
    ).toEqual({ models: [], skipped: [] });
  });

  it("fails when every chat model is skipped or the answer is not a list", () => {
    expect(() => read("openai", [rowOf("openai", { api: "other" })])).toThrow();
    expect(() =>
      readCatalogRows({ models: [] }, "openai", bundledOf("openai")),
    ).toThrow();
  });
});

describe("fetchPiCatalog", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  function answer(response: Response) {
    const fetch = vi.fn<typeof globalThis.fetch>(() =>
      Promise.resolve(response),
    );
    vi.stubGlobal("fetch", fetch);
    return fetch;
  }

  it("sends only the provider and the client version", async () => {
    const fetch = answer(Response.json([rowOf("openai", { id: "gpt-new" })]));

    const catalog = await fetchPiCatalog("openai", bundledOf("openai"));

    expect(catalog.models.map((model) => model.id)).toEqual(["gpt-new"]);
    const [url, init] = fetch.mock.calls[0] ?? [];
    expect(url instanceof URL ? url.href : url).toBe(
      "https://pi.dev/api/models/providers/openai?types=chat%2Cimage%2Cclassifier",
    );
    expect(init).toMatchObject({ credentials: "omit", redirect: "error" });
    expect(init?.body).toBeUndefined();
    expect(init?.headers).toEqual({
      accept: "application/json",
      "accept-encoding": "identity",
      "user-agent": `pi/${getClientVersion()}`,
    });
  });

  it("reports a client version that is too old as unsupported", async () => {
    answer(
      Response.json([], {
        headers: { "x-pi-model-catalog-minimum-version": "999.0.0" },
      }),
    );
    await expect(
      fetchPiCatalog("openai", bundledOf("openai")),
    ).rejects.toBeInstanceOf(PiCatalogUnsupportedError);
  });

  it("rejects an error status and an answer that is too large", async () => {
    answer(new Response("no", { status: 503 }));
    await expect(fetchPiCatalog("openai", bundledOf("openai"))).rejects.toThrow(
      "503",
    );

    answer(new Response(new Uint8Array(PI_CATALOG_MAX_BYTES + 1)));
    await expect(fetchPiCatalog("openai", bundledOf("openai"))).rejects.toThrow(
      "too large",
    );
  });
});
