import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vite-plus/test";

import type { AgentSelection } from "@/definitions/models.defn";
import { ModelSettingsStore } from "@/server/models/ModelSettingsStore";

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

describe("ModelSettingsStore", () => {
  let directory: string;
  let file: string;

  beforeEach(() => {
    directory = mkdtempSync(join(tmpdir(), "ai-assistant-model-settings-"));
    file = join(directory, "models.json");
  });

  afterEach(() => {
    rmSync(directory, { recursive: true, force: true });
  });

  it("reads the primary and fallback of an older file as the medium tier", () => {
    writeFileSync(
      file,
      JSON.stringify({ primary: haiku, fallback: gpt, providers: {} }),
    );
    const store = new ModelSettingsStore(file);

    expect(store.read().tiers).toEqual({
      medium: { primary: haiku, fallback: gpt },
    });

    store.update((settings) => settings);
    const saved = JSON.parse(readFileSync(file, "utf8")) as object;
    expect(saved).toMatchObject({ tiers: { medium: { primary: haiku } } });
    expect(saved).not.toHaveProperty("primary");
  });

  it("reads an older file without models as no tiers", () => {
    writeFileSync(file, JSON.stringify({ fallback: gpt, providers: {} }));

    expect(new ModelSettingsStore(file).read().tiers).toEqual({});
  });

  it("keeps tiers", () => {
    const store = new ModelSettingsStore(file);
    store.update((settings) => ({
      ...settings,
      tiers: { medium: { primary: haiku }, large: { primary: gpt } },
    }));

    expect(new ModelSettingsStore(file).read().tiers).toEqual({
      medium: { primary: haiku },
      large: { primary: gpt },
    });
  });
});
