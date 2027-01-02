import {
  type AuthContext,
  createModels,
  type CredentialStore,
  type Models,
  type MutableModels,
} from "@earendil-works/pi-ai";
import { registerBunOAuthFlows } from "@earendil-works/pi-ai/bun-oauth";

import {
  type Endpoint,
  isCatalogProviderId,
  isCustomEndpointId,
  ModelProviderId,
  type ThinkingLevel,
} from "@/definitions/models.defn";
import { createCatalogProvider } from "@/server/models/catalog";
import type { ClaudeCodeRuntime } from "@/server/models/claudeCode";
import { createEndpointProvider } from "@/server/models/endpoints";
import { FileCredentialStore } from "@/server/models/FileCredentialStore";
import {
  type CatalogFailure,
  ModelCatalogRefresh,
} from "@/server/models/ModelCatalogRefresh";
import {
  ModelCatalogs,
  type ResolvedModel,
} from "@/server/models/ModelCatalogs";
import { ModelLoginFlows } from "@/server/models/ModelLoginFlows";
import { ModelSettingsStore } from "@/server/models/ModelSettingsStore";
import {
  requestPolicy,
  withRequestPolicy,
} from "@/server/models/requestPolicy";
import {
  FallbackState,
  type FallbackSwitch,
  withTiers,
} from "@/server/models/tiers";
import type { Paths } from "@/server/paths";

const storedCredentialsOnly: AuthContext = {
  env: () => Promise.resolve(undefined),
  fileExists: () => Promise.resolve(false),
};

export type ModelRuntime = {
  models: MutableModels;
  agentModels: Models;
  fallback: FallbackState;
  credentials: CredentialStore;
  settings: ModelSettingsStore;
  logins: ModelLoginFlows;
  claude: ClaudeCodeRuntime;
  catalogs: ModelCatalogs;
  catalogRefresh: ModelCatalogRefresh;
};

export function createAgentModels(
  credentials: CredentialStore,
  settings: Pick<ModelSettingsStore, "read">,
  claude: ClaudeCodeRuntime,
  catalogs: ModelCatalogs,
): MutableModels {
  registerBunOAuthFlows();
  const models = createModels({
    credentials,
    authContext: storedCredentialsOnly,
  });
  for (const id of ModelProviderId.options) {
    models.setProvider(
      withRequestPolicy(createCatalogProvider(id, claude, catalogs), () =>
        requestPolicy(id, settings.read()),
      ),
    );
  }
  syncEndpoints(models, readableEndpoints(settings));
  return models;
}

export function resolveSelection(
  models: Pick<Models, "getModel">,
  catalogs: Pick<ModelCatalogs, "resolve">,
  selection: {
    provider: string;
    modelId: string;
    thinkingLevel: ThinkingLevel;
  },
): ResolvedModel | undefined {
  if (isCatalogProviderId(selection.provider)) {
    return catalogs.resolve(selection.provider, selection);
  }
  const model = models.getModel(selection.provider, selection.modelId);
  return model === undefined ? undefined : { model, issue: null, error: null };
}

function readableEndpoints(
  settings: Pick<ModelSettingsStore, "read">,
): readonly Endpoint[] {
  try {
    return settings.read().endpoints;
  } catch {
    return [];
  }
}

export function syncEndpoints(
  models: MutableModels,
  endpoints: readonly Endpoint[],
) {
  const wanted = new Set(endpoints.map((endpoint) => endpoint.id));
  for (const provider of models.getProviders()) {
    if (isCustomEndpointId(provider.id) && !wanted.has(provider.id)) {
      models.deleteProvider(provider.id);
    }
  }
  for (const endpoint of endpoints) {
    models.setProvider(createEndpointProvider(endpoint));
  }
}

export type ModelRuntimeDeps = {
  claudeCommand: string;
  onFallback: (event: FallbackSwitch) => void;
  onCatalogFailure?: (failure: CatalogFailure) => void;
};

export function createModelRuntime(
  paths: Pick<
    Paths,
    "authFile" | "modelSettingsFile" | "modelCatalogFile" | "claudeConfig"
  >,
  deps: ModelRuntimeDeps,
): ModelRuntime {
  const credentials = new FileCredentialStore(paths.authFile);
  const settings = new ModelSettingsStore(paths.modelSettingsFile);
  const claude = { command: deps.claudeCommand, configDir: paths.claudeConfig };
  const catalogs = new ModelCatalogs(paths.modelCatalogFile, claude);
  const models = createAgentModels(credentials, settings, claude, catalogs);
  const fallback = new FallbackState();
  const catalogRefresh = new ModelCatalogRefresh({
    models,
    credentials,
    settings,
    catalogs,
    fallback,
    claude,
    onFailure: deps.onCatalogFailure,
  });
  return {
    models,
    agentModels: withTiers(models, {
      tiers: () => settings.read().tiers,
      resolve: (slot) => resolveSelection(models, catalogs, slot),
      hasCredentials: async (provider) =>
        isCustomEndpointId(provider) ||
        (await credentials.read(provider)) !== undefined,
      state: fallback,
      onSwitch: deps.onFallback,
    }),
    fallback,
    credentials,
    settings,
    logins: new ModelLoginFlows({ models, settings }),
    claude,
    catalogs,
    catalogRefresh,
  };
}

declare global {
  var sharedModelRuntimes: Map<string, ModelRuntime> | undefined;
}

export function getSharedModelRuntime(
  paths: Pick<
    Paths,
    | "root"
    | "authFile"
    | "modelSettingsFile"
    | "modelCatalogFile"
    | "claudeConfig"
  >,
  deps: ModelRuntimeDeps,
): ModelRuntime {
  globalThis.sharedModelRuntimes ??= new Map();
  let runtime = globalThis.sharedModelRuntimes.get(paths.root);
  if (runtime === undefined) {
    runtime = createModelRuntime(paths, deps);
    globalThis.sharedModelRuntimes.set(paths.root, runtime);
  }
  return runtime;
}
