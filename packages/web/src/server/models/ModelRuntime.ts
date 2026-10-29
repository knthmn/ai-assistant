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
  isCustomEndpointId,
  ModelProviderId,
} from "@/definitions/models.defn";
import { createCatalogProvider } from "@/server/models/catalog";
import type { ClaudeCodeRuntime } from "@/server/models/claudeCode";
import { createEndpointProvider } from "@/server/models/endpoints";
import {
  FallbackState,
  type FallbackSwitch,
  withFallback,
} from "@/server/models/fallback";
import { FileCredentialStore } from "@/server/models/FileCredentialStore";
import { ModelLoginFlows } from "@/server/models/ModelLoginFlows";
import { ModelSettingsStore } from "@/server/models/ModelSettingsStore";
import {
  requestPolicy,
  withRequestPolicy,
} from "@/server/models/requestPolicy";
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
};

export function createAgentModels(
  credentials: CredentialStore,
  settings: Pick<ModelSettingsStore, "read">,
  claude: ClaudeCodeRuntime,
): MutableModels {
  registerBunOAuthFlows();
  const models = createModels({
    credentials,
    authContext: storedCredentialsOnly,
  });
  for (const id of ModelProviderId.options) {
    models.setProvider(
      withRequestPolicy(createCatalogProvider(id, claude), () =>
        requestPolicy(id, settings.read()),
      ),
    );
  }
  syncEndpoints(models, readableEndpoints(settings));
  return models;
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
};

export function createModelRuntime(
  paths: Pick<Paths, "authFile" | "modelSettingsFile" | "claudeConfig">,
  deps: ModelRuntimeDeps,
): ModelRuntime {
  const credentials = new FileCredentialStore(paths.authFile);
  const settings = new ModelSettingsStore(paths.modelSettingsFile);
  const claude = { command: deps.claudeCommand, configDir: paths.claudeConfig };
  const models = createAgentModels(credentials, settings, claude);
  const fallback = new FallbackState();
  return {
    models,
    agentModels: withFallback(models, {
      selection: () => settings.read(),
      state: fallback,
      onSwitch: deps.onFallback,
    }),
    fallback,
    credentials,
    settings,
    logins: new ModelLoginFlows({ models, settings }),
    claude,
  };
}

declare global {
  var sharedModelRuntimes: Map<string, ModelRuntime> | undefined;
}

export function getSharedModelRuntime(
  paths: Pick<
    Paths,
    "root" | "authFile" | "modelSettingsFile" | "claudeConfig"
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
