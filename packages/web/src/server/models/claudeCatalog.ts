import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { isDeepStrictEqual } from "node:util";

import type { Api, Model } from "@earendil-works/pi-ai";
import { getBuiltinModels } from "@earendil-works/pi-ai/providers/all";
import * as z from "zod";

import type { ThinkingLevel } from "@/definitions/models.defn";
import type { ClaudeCodeRuntime } from "@/server/models/claudeCode";
import {
  CatalogModelName,
  fetchPiMetadata,
  type ModelMetadata,
  SavedModel,
} from "@/server/models/piCatalog";
import {
  ClaudeCatalogUnsupportedError,
  ClaudeDiscoveryError,
  discoverClaudeModels,
  inheritedEnvironment,
} from "@/server/vendor/pi-claude-code/claude-cli";
import { API_ID } from "@/server/vendor/pi-claude-code/model-catalog";

const MAX_ROWS = 1000;
const LARGE_CONTEXT = "[1m]";
const LARGE_NAME = " (1M context)";
const EFFORTS = ["low", "medium", "high", "xhigh", "max"] as const;
type Effort = (typeof EFFORTS)[number];

export const claudeEntrySchema = z.object({
  model: SavedModel,
  route: z.object({
    value: z.string(),
    resolvedModel: z.string(),
    adaptive: z.boolean(),
    disabled: z.boolean(),
    nativeToolChanges: z.boolean(),
    efforts: z.array(z.string()),
  }),
  alias: z.string().nullable(),
});
export type ClaudeEntry = z.infer<typeof claudeEntrySchema>;

export const claudeCatalogSchema = z.object({
  entries: z.array(claudeEntrySchema),
  incomplete: z.array(
    z.object({
      id: z.string(),
      name: z.string(),
      adaptive: z.boolean(),
      efforts: z.array(z.string()),
    }),
  ),
  unreadable: z.array(
    z.object({
      value: z.string(),
      id: z.string().nullable(),
      name: z.string(),
    }),
  ),
  aliases: z.record(z.string(), z.string()),
});
export type ClaudeCatalog = z.infer<typeof claudeCatalogSchema>;
type IncompleteClaudeModel = ClaudeCatalog["incomplete"][number];

const Identifier = z
  .string()
  .max(200)
  .regex(/^[a-zA-Z0-9][a-zA-Z0-9._:/-]*(?:\[1m\])?$/u);
const rowSchema = z.object({
  value: Identifier,
  resolvedModel: Identifier.nullish(),
  displayName: CatalogModelName.optional().catch(undefined),
  supportsAdaptiveThinking: z.boolean().optional(),
  supportsEffort: z.boolean().optional(),
  supportedEffortLevels: z.array(z.string().max(32)).max(20).optional(),
});
type Row = z.infer<typeof rowSchema>;
const listedRowSchema = z.object({
  value: Identifier,
  resolvedModel: Identifier.nullish().catch(undefined),
  displayName: CatalogModelName.optional().catch(undefined),
});
type ListedRow = z.infer<typeof listedRowSchema>;
const unnamedRowSchema = listedRowSchema
  .omit({ value: true })
  .extend({ resolvedModel: Identifier });
const OtherType = z.object({
  type: z.enum(["image", "classifier", "embedding", "audio", "video"]),
});

function readRows(models: readonly unknown[]): {
  rows: Row[];
  unreadable: ListedRow[];
} {
  const listed = models.flatMap((raw) => {
    if (OtherType.safeParse(raw).success) return [];
    const row = listedRowSchema.safeParse(raw);
    return row.success ? [{ raw, row: row.data }] : [];
  });
  const unnamed = models.flatMap((raw): ListedRow[] => {
    if (OtherType.safeParse(raw).success) return [];
    if (listedRowSchema.safeParse(raw).success) return [];
    const row = unnamedRowSchema.safeParse(raw);
    return row.success ? [{ ...row.data, value: row.data.resolvedModel }] : [];
  });
  const byValue = Map.groupBy(listed, ({ row }) => row.value);
  const rows: Row[] = [];
  const unreadable: ListedRow[] = [...unnamed];
  for (const [first, ...others] of byValue.values()) {
    if (first === undefined) continue;
    const row = rowSchema.safeParse(first.raw);
    if (
      row.success &&
      others.every((other) => isDeepStrictEqual(other.raw, first.raw))
    ) {
      rows.push(row.data);
    } else {
      unreadable.push(first.row, ...others.map((other) => other.row));
    }
  }
  return { rows, unreadable };
}

function exactModelId(row: ListedRow): string | null {
  const resolved =
    row.resolvedModel ?? (row.value.startsWith("claude-") ? row.value : null);
  if (resolved === null) return null;
  return row.value.endsWith(LARGE_CONTEXT) && !resolved.endsWith(LARGE_CONTEXT)
    ? `${resolved}${LARGE_CONTEXT}`
    : resolved;
}

function preference(row: Row): number {
  if (row.value === exactModelId(row)) return 0;
  return row.value === "default" ? 2 : 1;
}

function effortsOf(row: Row): Effort[] {
  return EFFORTS.filter((level) => row.supportedEffortLevels?.includes(level));
}

export function claudeLevels(
  efforts: readonly string[],
  metadata: Pick<ModelMetadata, "thinkingLevelMap">,
): ThinkingLevel[] {
  return [
    ...(efforts.includes("low") && metadata.thinkingLevelMap?.minimal !== null
      ? (["minimal"] as const)
      : []),
    ...EFFORTS.filter((level) => efforts.includes(level)),
  ];
}

function entryOf(
  id: string,
  row: Row,
  metadata: ModelMetadata,
): Omit<ClaudeEntry, "alias"> | undefined {
  const efforts = effortsOf(row);
  const adaptive = row.supportsAdaptiveThinking === true;
  const disabled = metadata.thinkingLevelMap?.off !== null;
  const usable =
    (disabled || adaptive) &&
    (efforts.length > 0 ||
      (row.supportsEffort !== true && !adaptive && disabled));
  if (!usable) return undefined;
  const levels = claudeLevels(efforts, metadata);
  return {
    route: {
      value: id,
      resolvedModel: id,
      adaptive,
      disabled,
      nativeToolChanges:
        metadata.compat !== undefined &&
        "supportsMidConvoToolChanges" in metadata.compat &&
        metadata.compat.supportsMidConvoToolChanges === true,
      efforts: levels,
    },
    model: {
      type: "chat",
      api: API_ID,
      baseUrl: "process://claude-code",
      provider: "claude-code",
      id,
      name:
        id.endsWith(LARGE_CONTEXT) && !metadata.name.endsWith(LARGE_NAME)
          ? `${metadata.name}${LARGE_NAME}`
          : metadata.name,
      input: metadata.input,
      cost: metadata.cost,
      contextWindow: metadata.contextWindow,
      maxTokens: metadata.maxTokens,
      ...(metadata.inputLimits === undefined
        ? {}
        : { inputLimits: metadata.inputLimits }),
      ...(metadata.promptCache === undefined
        ? {}
        : { promptCache: metadata.promptCache }),
      reasoning: levels.length > 0,
      thinkingLevelMap: {
        ...Object.fromEntries(
          ["minimal", ...EFFORTS].map((level) => [
            level,
            levels.some((item) => item === level) ? level : null,
          ]),
        ),
        ...(disabled ? {} : { off: null }),
      },
    },
  };
}

export function readClaudeCatalog(
  models: readonly unknown[],
  metadataOf: (id: string) => readonly ModelMetadata[],
): ClaudeCatalog {
  const invalid = () => new ClaudeDiscoveryError("Invalid Claude Code catalog");
  if (models.length > MAX_ROWS) throw invalid();
  const { rows, unreadable } = readRows(models);
  if (rows.length === 0) throw invalid();
  if (rows.every((row) => exactModelId(row) === null)) {
    throw new ClaudeCatalogUnsupportedError(
      "Claude Code does not report exact models",
    );
  }

  const chosen = new Map<string, Row>();
  const aliasOf = new Map<string, string>();
  for (const row of [...rows].sort(
    (a, b) =>
      preference(a) - preference(b) ||
      a.value.length - b.value.length ||
      a.value.localeCompare(b.value),
  )) {
    const id = exactModelId(row) ?? row.value;
    if (!chosen.has(id)) chosen.set(id, row);
    if (row.value !== id && !aliasOf.has(id)) aliasOf.set(id, row.value);
  }

  const entries: ClaudeEntry[] = [];
  const incomplete: IncompleteClaudeModel[] = [];
  for (const [id, row] of chosen) {
    const exact = exactModelId(row) !== null;
    const entry = exact
      ? metadataOf(id)
          .map((metadata) => entryOf(id, row, metadata))
          .find((item) => item !== undefined)
      : undefined;
    if (entry !== undefined) {
      entries.push({ ...entry, alias: aliasOf.get(id) ?? null });
      continue;
    }
    incomplete.push({
      id,
      name: row.displayName ?? row.value,
      adaptive: row.supportsAdaptiveThinking === true,
      efforts: effortsOf(row),
    });
  }
  const names = new Map(
    entries.map((entry) => [entry.model.id, entry.model.name]),
  );
  return {
    entries,
    incomplete,
    unreadable: unreadable
      .map((row) => ({
        value: row.value,
        id: exactModelId(row),
        name: row.displayName ?? row.value,
      }))
      .filter(({ id }) => id === null || !chosen.has(id)),
    aliases: Object.fromEntries(
      [...unreadable, ...rows].map((row) => [
        row.value,
        names.get(exactModelId(row) ?? row.value) ??
          row.displayName ??
          row.value,
      ]),
    ),
  };
}

function savedMetadata(
  previous: readonly ClaudeEntry[],
  id: string,
): ModelMetadata[] {
  return previous
    .filter((entry) => entry.model.id === id)
    .map(({ model, route }) => ({
      ...model,
      compat: { supportsMidConvoToolChanges: route.nativeToolChanges },
    }));
}

export async function fetchClaudeCatalog(
  runtime: ClaudeCodeRuntime,
  token: string,
  previous: readonly ClaudeEntry[],
): Promise<ClaudeCatalog> {
  const cwd = join(runtime.configDir, "workspace");
  await mkdir(cwd, { recursive: true, mode: 0o700 });
  const { models } = await discoverClaudeModels(
    {
      ...inheritedEnvironment(),
      PI_CLAUDE_CODE_COMMAND: runtime.command,
      PI_CLAUDE_CODE_CONFIG_DIR: runtime.configDir,
      CLAUDE_CODE_OAUTH_TOKEN: token,
    },
    cwd,
  );
  if (JSON.stringify(models).includes(token)) {
    throw new ClaudeDiscoveryError("Invalid Claude Code catalog");
  }
  const bundled: readonly Model<Api>[] = getBuiltinModels("anthropic");
  const live = await fetchPiMetadata("anthropic").catch(() => undefined);
  return readClaudeCatalog(models, (id) => {
    const exact = id.endsWith(LARGE_CONTEXT)
      ? id.slice(0, -LARGE_CONTEXT.length)
      : id;
    return [
      ...[...(live?.models ?? []), ...bundled].filter(
        (model) => model.id === exact,
      ),
      ...(live === undefined || live.unreadable.has(exact)
        ? savedMetadata(previous, id)
        : []),
    ];
  });
}
