import { readFileSync } from "node:fs";

import {
  type Api,
  getClientVersion,
  getSupportedThinkingLevels,
  type Model,
} from "@earendil-works/pi-ai";
import * as z from "zod";

import {
  type AgentSelection,
  CATALOG_NAMES_MAX,
  CatalogFailureType,
  type CatalogNamesDto,
  isCatalogProviderId,
  type ModelCatalogDto,
  ModelProviderId,
  type SelectionIssue,
  ThinkingLevel,
} from "@/definitions/models.defn";
import { PROVIDERS } from "@/server/models/catalog";
import {
  type ClaudeCatalog,
  claudeCatalogSchema,
  type ClaudeEntry,
  claudeEntrySchema,
  claudeLevels,
} from "@/server/models/claudeCatalog";
import {
  bundledClaudeRoutes,
  CLAUDE_CODE_PROVIDER,
  type ClaudeCodeRuntime,
} from "@/server/models/claudeCode";
import {
  type PiCatalog,
  readCatalogModel,
  SavedModel,
} from "@/server/models/piCatalog";
import { writeJsonFile } from "@/server/models/writeJsonFile";
import type { ClaudeCatalogRoute } from "@/server/vendor/pi-claude-code/model-catalog";

const keptModelSchema = z.object({
  modelId: z.string(),
  thinkingLevel: ThinkingLevel,
  model: SavedModel,
  claude: claudeEntrySchema.omit({ model: true }).nullable(),
});
type KeptModel = z.infer<typeof keptModelSchema>;

const snapshotSchema = z.object({
  checkedAt: z.iso.datetime(),
  clientVersion: z.string(),
  models: z.array(SavedModel),
  claude: claudeCatalogSchema
    .omit({ entries: true })
    .extend({ entries: z.array(claudeEntrySchema) })
    .nullable(),
  skipped: z.array(z.object({ id: z.string(), name: z.string() })),
  added: z.array(z.string()),
  empty: z.boolean(),
  kept: z.array(keptModelSchema),
});
type Snapshot = z.infer<typeof snapshotSchema>;

const Failure = z.object({ type: CatalogFailureType, at: z.iso.datetime() });
const providerStateSchema = z.object({
  snapshot: snapshotSchema.nullable(),
  failure: Failure.nullable(),
});
type ProviderState = z.infer<typeof providerStateSchema>;
type States = Partial<Record<ModelProviderId, ProviderState>>;

const StoredFile = z.object({
  version: z.literal(1),
  providers: z.record(z.string(), z.unknown()),
});

export type ResolvedModel = {
  model: Model<Api>;
  issue: SelectionIssue | null;
  error: string | null;
};

export type FetchedCatalog =
  | { source: "pi"; catalog: PiCatalog }
  | { source: "claude"; catalog: ClaudeCatalog };

function supports(model: Model<Api>, level: ThinkingLevel): boolean {
  return getSupportedThinkingLevels(model).includes(level);
}

function namesDto(names: readonly string[]): CatalogNamesDto {
  return { count: names.length, names: names.slice(0, CATALOG_NAMES_MAX) };
}

function blockedError(
  modelName: string,
  issue: Extract<SelectionIssue, { state: "blocked" }>,
): string {
  switch (issue.reason) {
    case "aliasMoved":
      return `Claude's "${issue.alias}" now means ${issue.newModel}, and Claude Code no longer lists ${modelName}. Choose a model in Settings.`;
    case "aliasUnlisted":
      return `Claude Code no longer lists "${issue.alias}" (${modelName}). Choose a model in Settings.`;
    case "levelRemoved":
      return `Claude Code no longer offers the selected thinking level for ${modelName}. Choose again in Settings.`;
  }
}

export class ModelCatalogs {
  readonly #file: string;
  readonly #claude: ClaudeCodeRuntime;
  readonly #bundled = new Map<ModelProviderId, readonly Model<Api>[]>();
  readonly #offered = new Map<ModelProviderId, readonly Model<Api>[]>();
  #states: States | undefined;

  constructor(file: string, claude: ClaudeCodeRuntime) {
    this.#file = file;
    this.#claude = claude;
  }

  offered(provider: ModelProviderId): readonly Model<Api>[] {
    let models = this.#offered.get(provider);
    if (models === undefined) {
      models = this.#merge(provider);
      this.#offered.set(provider, models);
    }
    return models;
  }

  bundled(provider: ModelProviderId): readonly Model<Api>[] {
    let models = this.#bundled.get(provider);
    if (models === undefined) {
      models = PROVIDERS[provider].create(this.#claude).getModels();
      this.#bundled.set(provider, models);
    }
    return models;
  }

  claudeEntries(): readonly ClaudeEntry[] {
    return this.#snapshot(CLAUDE_CODE_PROVIDER)?.claude?.entries ?? [];
  }

  resolve(
    provider: ModelProviderId,
    selection: Pick<AgentSelection, "modelId" | "thinkingLevel">,
  ): ResolvedModel | undefined {
    const snapshot = this.#snapshot(provider);
    if (snapshot?.claude) {
      const claude = this.#resolveClaude(snapshot.claude, selection);
      return claude === undefined
        ? undefined
        : {
            model: claude.model,
            issue: claude.issue,
            error:
              claude.issue?.state === "blocked"
                ? blockedError(claude.model.name, claude.issue)
                : null,
          };
    }
    const offered = this.offered(provider).find(
      (model) => model.id === selection.modelId,
    );
    if (offered !== undefined && supports(offered, selection.thinkingLevel)) {
      return { model: offered, issue: null, error: null };
    }
    const kept = this.#kept(provider, selection);
    if (kept === undefined) {
      const model =
        snapshot?.models.find(
          (item) =>
            item.id === selection.modelId &&
            supports(item, selection.thinkingLevel),
        ) ?? offered;
      return model === undefined
        ? undefined
        : { model, issue: null, error: null };
    }
    const skipped =
      snapshot?.skipped.some((model) => model.id === selection.modelId) ===
      true;
    return {
      model: kept.model,
      issue:
        offered !== undefined
          ? { state: "kept", reason: "levelRemoved" }
          : skipped
            ? null
            : { state: "kept", reason: "unlisted" },
      error: null,
    };
  }

  claudeRoute(modelId: string): ClaudeCatalogRoute | undefined {
    const snapshot = this.#snapshot(CLAUDE_CODE_PROVIDER);
    if (!snapshot?.claude) return bundledClaudeRoutes.get(modelId)?.route;
    const { claude } = snapshot;
    const entry = claude.entries.find((item) => item.model.id === modelId);
    if (entry !== undefined) return entry.route;
    for (const kept of snapshot.kept) {
      if (kept.model.id !== modelId) continue;
      const resolved = this.#resolveClaude(claude, kept);
      if (resolved !== undefined && resolved.issue?.state !== "blocked") {
        return resolved.route;
      }
    }
    return undefined;
  }

  commit(
    provider: ModelProviderId,
    fetched: FetchedCatalog,
    selections: readonly AgentSelection[],
  ) {
    const before = new Set(this.offered(provider).map((model) => model.id));
    const kept = new Map<string, KeptModel>();
    for (const selection of selections) {
      if (selection.provider !== provider) continue;
      const model = this.#keep(provider, selection);
      if (model !== undefined) {
        kept.set(`${selection.thinkingLevel}:${selection.modelId}`, model);
      }
    }
    const models =
      fetched.source === "pi"
        ? fetched.catalog.models
        : fetched.catalog.entries.map((entry) => entry.model);
    const snapshot: Snapshot = {
      checkedAt: new Date().toISOString(),
      clientVersion: getClientVersion(),
      models: fetched.source === "pi" ? models : [],
      claude: fetched.source === "claude" ? fetched.catalog : null,
      skipped: fetched.source === "pi" ? fetched.catalog.skipped : [],
      added: models
        .filter((model) => !before.has(model.id))
        .map((model) => model.name)
        .sort((a, b) => a.localeCompare(b)),
      empty: models.length === 0,
      kept: [...kept.values()],
    };
    this.#save({
      ...this.#load(),
      [provider]: { snapshot, failure: null },
    });
  }

  fail(provider: ModelProviderId, type: CatalogFailureType) {
    const states: States = {
      ...this.#load(),
      [provider]: {
        snapshot: this.#snapshot(provider) ?? null,
        failure: { type, at: new Date().toISOString() },
      },
    };
    try {
      this.#save(states);
    } catch {
      this.#states = states;
    }
  }

  remove(provider: ModelProviderId) {
    const { [provider]: removed, ...rest } = this.#load();
    if (removed !== undefined) this.#save(rest);
  }

  dto(provider: ModelProviderId, checking: boolean): ModelCatalogDto {
    const state = this.#load()[provider];
    const snapshot = state?.snapshot;
    const bundled = new Set(this.bundled(provider).map((model) => model.id));
    return {
      source: provider === CLAUDE_CODE_PROVIDER ? "claude" : "pi",
      checking,
      checkedAt: snapshot?.checkedAt ?? null,
      empty: snapshot?.empty ?? false,
      added: namesDto(snapshot?.added ?? []),
      skipped: namesDto(
        snapshot?.claude
          ? [...new Set(snapshot.claude.unreadable.map((row) => row.name))]
          : (snapshot?.skipped ?? [])
              .filter((model) => !bundled.has(model.id))
              .map((model) => model.name),
      ),
      incomplete: namesDto(
        (snapshot?.claude?.incomplete ?? []).map((model) => model.name),
      ),
      failure: state?.failure ?? null,
    };
  }

  #merge(provider: ModelProviderId): readonly Model<Api>[] {
    const bundled = this.bundled(provider);
    const snapshot = this.#snapshot(provider);
    if (snapshot === undefined) return bundled;
    if (snapshot.claude) {
      return snapshot.claude.entries.map((entry) => entry.model);
    }
    const saved = snapshot.models.filter(
      (model) => readCatalogModel(model, provider, bundled) !== undefined,
    );
    const layers =
      snapshot.clientVersion === getClientVersion()
        ? [...bundled, ...saved]
        : [...saved, ...bundled];
    return [...new Map(layers.map((model) => [model.id, model])).values()];
  }

  #resolveClaude(
    catalog: ClaudeCatalog,
    selection: Pick<AgentSelection, "modelId" | "thinkingLevel">,
  ):
    | {
        model: Model<Api>;
        route: ClaudeCatalogRoute;
        issue: SelectionIssue | null;
      }
    | undefined {
    const { thinkingLevel } = selection;
    const kept = this.#kept(CLAUDE_CODE_PROVIDER, selection);
    const id = kept?.claude?.route.resolvedModel ?? selection.modelId;
    const levelRemoved = { state: "blocked", reason: "levelRemoved" } as const;

    const entry = catalog.entries.find((item) => item.model.id === id);
    if (entry !== undefined) {
      return {
        model: entry.model,
        route: entry.route,
        issue: supports(entry.model, thinkingLevel) ? null : levelRemoved,
      };
    }
    if (!kept?.claude) return undefined;
    const { model } = kept;
    const { route, alias } = kept.claude;

    const incomplete = catalog.incomplete.find((item) => item.id === id);
    if (incomplete !== undefined) {
      const efforts = claudeLevels(incomplete.efforts, model);
      const usable =
        thinkingLevel === "off"
          ? route.disabled
          : efforts.includes(thinkingLevel);
      return {
        model,
        route: { ...route, adaptive: incomplete.adaptive, efforts },
        issue: usable ? null : levelRemoved,
      };
    }
    const unreadable = catalog.unreadable.some((row) =>
      row.id === null ? row.value === alias : row.id === id,
    );
    const unidentified = catalog.incomplete.some((item) => item.id === alias);
    if (unreadable || unidentified) return { model, route, issue: null };
    if (alias === null) {
      return { model, route, issue: { state: "kept", reason: "unlisted" } };
    }
    const newModel = Object.hasOwn(catalog.aliases, alias)
      ? catalog.aliases[alias]
      : undefined;
    return {
      model,
      route,
      issue:
        newModel === undefined
          ? { state: "blocked", reason: "aliasUnlisted", alias }
          : { state: "blocked", reason: "aliasMoved", alias, newModel },
    };
  }

  #kept(
    provider: ModelProviderId,
    {
      modelId,
      thinkingLevel,
    }: Pick<AgentSelection, "modelId" | "thinkingLevel">,
  ): KeptModel | undefined {
    return this.#snapshot(provider)?.kept.find(
      (item) =>
        item.modelId === modelId && item.thinkingLevel === thinkingLevel,
    );
  }

  #keep(
    provider: ModelProviderId,
    selection: AgentSelection,
  ): KeptModel | undefined {
    const { modelId, thinkingLevel } = selection;
    const previous = this.#kept(provider, selection);
    const resolved = this.resolve(provider, selection);
    if (resolved === undefined || resolved.issue !== null) return previous;
    if (provider !== CLAUDE_CODE_PROVIDER) {
      return { modelId, thinkingLevel, model: resolved.model, claude: null };
    }

    const bundled = bundledClaudeRoutes.get(modelId);
    const id =
      this.#snapshot(provider)?.claude == null
        ? (bundled?.route.resolvedModel ?? modelId)
        : resolved.model.id;
    const route = this.claudeRoute(id);
    const model = this.offered(provider).find((item) => item.id === id);
    if (route === undefined || model === undefined) return previous;
    const entry = this.claudeEntries().find((item) => item.model.id === id);
    return {
      modelId,
      thinkingLevel,
      model,
      claude: {
        route,
        alias:
          previous?.claude?.alias ??
          (entry === undefined ? bundled?.alias : entry.alias) ??
          null,
      },
    };
  }

  #snapshot(provider: ModelProviderId): Snapshot | undefined {
    return this.#load()[provider]?.snapshot ?? undefined;
  }

  #load(): States {
    this.#states ??= this.#read();
    return this.#states;
  }

  #read(): States {
    let value: unknown;
    try {
      value = JSON.parse(readFileSync(this.#file, "utf8"));
    } catch {
      return {};
    }
    const file = StoredFile.safeParse(value);
    if (!file.success) return {};
    const states: States = {};
    for (const [id, stored] of Object.entries(file.data.providers)) {
      const state = providerStateSchema.safeParse(stored);
      if (isCatalogProviderId(id) && state.success) states[id] = state.data;
    }
    return states;
  }

  #save(states: States) {
    writeJsonFile(this.#file, { version: 1, providers: states });
    this.#states = states;
    this.#offered.clear();
  }
}
