import {
  type CredentialStore,
  type Models,
  ModelsError,
} from "@earendil-works/pi-ai";

import {
  type CatalogFailureType,
  type CatalogRefreshDto,
  type ModelProviderId,
  ModelChoice,
  type TierSlotRole,
} from "@/definitions/models.defn";
import { fetchClaudeCatalog } from "@/server/models/claudeCatalog";
import {
  CLAUDE_CODE_PROVIDER,
  type ClaudeCodeRuntime,
} from "@/server/models/claudeCode";
import type {
  FetchedCatalog,
  ModelCatalogs,
} from "@/server/models/ModelCatalogs";
import {
  type ModelSettingsStore,
  settingsSelections,
} from "@/server/models/ModelSettingsStore";
import {
  fetchPiCatalog,
  PiCatalogUnsupportedError,
} from "@/server/models/piCatalog";
import type { FallbackState } from "@/server/models/tiers";
import {
  ClaudeCatalogMissingCliError,
  ClaudeCatalogUnsupportedError,
} from "@/server/vendor/pi-claude-code/claude-cli";

class SignInError extends Error {}

type Run = {
  providers: readonly ModelProviderId[];
  pending: Set<ModelProviderId>;
  done: Promise<void>;
};

export type CatalogFailure = {
  provider: ModelProviderId;
  type: CatalogFailureType;
};

function causeText(error: unknown): string {
  return error instanceof Error
    ? `${error.message} ${causeText(error.cause)}`
    : "";
}

function failureType(error: unknown): CatalogFailureType {
  if (error instanceof SignInError) return "signIn";
  if (error instanceof ClaudeCatalogMissingCliError) return "missingCli";
  if (
    error instanceof ClaudeCatalogUnsupportedError ||
    error instanceof PiCatalogUnsupportedError
  ) {
    return "unsupported";
  }
  return "failed";
}

export class ModelCatalogRefresh {
  #run: Run | undefined;

  constructor(
    private deps: {
      models: Pick<Models, "getAuth">;
      credentials: Pick<CredentialStore, "modify">;
      settings: Pick<ModelSettingsStore, "read">;
      catalogs: ModelCatalogs;
      fallback: Pick<FallbackState, "clear">;
      claude: ClaudeCodeRuntime;
      onFailure?: ((failure: CatalogFailure) => void) | undefined;
    },
  ) {}

  start(providers: readonly ModelProviderId[]): Promise<void> {
    if (this.#run !== undefined) return this.#run.done;
    const pending = new Set(providers);
    const run: Run = { providers, pending, done: Promise.resolve() };
    this.#run = run;
    run.done = Promise.all(
      providers.map((provider) =>
        this.#refresh(provider).finally(() => pending.delete(provider)),
      ),
    ).then(() => {
      this.#run = undefined;
    });
    return run.done;
  }

  status(): CatalogRefreshDto {
    const total = this.#run?.providers.length ?? 0;
    return {
      running: this.#run !== undefined,
      checked: total - (this.#run?.pending.size ?? 0),
      total,
    };
  }

  isChecking(provider: ModelProviderId): boolean {
    return this.#run?.pending.has(provider) === true;
  }

  async #refresh(provider: ModelProviderId): Promise<void> {
    let token: string | undefined;
    let outcome: { fetched: FetchedCatalog } | { failure: CatalogFailureType };
    try {
      if (provider === CLAUDE_CODE_PROVIDER) token = await this.#claudeToken();
      outcome = { fetched: await this.#fetch(provider, token) };
    } catch (error) {
      outcome = { failure: failureType(error) };
    }
    try {
      await this.deps.credentials.modify(provider, (credential) => {
        if (credential === undefined) return Promise.resolve(undefined);
        // bearer:disable javascript_lang_observable_timing
        const signInChanged =
          token !== undefined &&
          (credential.type !== "oauth" || credential.access !== token);
        if (signInChanged) this.#fail(provider, "signInChanged");
        else if ("failure" in outcome) this.#fail(provider, outcome.failure);
        else this.#commit(provider, outcome.fetched);
        return Promise.resolve(undefined);
      });
    } catch {
      this.#fail(provider, "failed");
    }
  }

  async #fetch(
    provider: ModelProviderId,
    token: string | undefined,
  ): Promise<FetchedCatalog> {
    const { catalogs, claude } = this.deps;
    if (token === undefined) {
      return {
        source: "pi",
        catalog: await fetchPiCatalog(provider, catalogs.bundled(provider)),
      };
    }
    return {
      source: "claude",
      catalog: await fetchClaudeCatalog(
        claude,
        token,
        catalogs.claudeEntries(),
      ),
    };
  }

  async #claudeToken(): Promise<string> {
    let token: string | undefined;
    try {
      token = (await this.deps.models.getAuth(CLAUDE_CODE_PROVIDER))?.auth
        .apiKey;
    } catch (error) {
      if (
        error instanceof ModelsError &&
        error.code === "oauth" &&
        /status=40[013]\b/.test(causeText(error))
      ) {
        throw new SignInError("Claude is not signed in");
      }
      throw error;
    }
    if (token === undefined) throw new SignInError("Claude is not signed in");
    return token;
  }

  #commit(provider: ModelProviderId, fetched: FetchedCatalog) {
    const { catalogs, fallback, settings } = this.deps;
    const { tiers } = settings.read();
    const blocked = (role: TierSlotRole) =>
      ModelChoice.options.filter((tier) => {
        const selection = (tiers[tier] ?? tiers.medium)?.[role];
        return (
          selection?.provider === provider &&
          catalogs.resolve(provider, selection)?.issue?.state === "blocked"
        );
      });
    const before = blocked("primary");
    catalogs.commit(provider, fetched, settingsSelections({ tiers }));
    const after = blocked("primary");
    for (const tier of before) {
      if (!after.includes(tier)) fallback.clear(tier);
    }
    for (const tier of blocked("fallback")) fallback.clear(tier);
  }

  #fail(provider: ModelProviderId, type: CatalogFailureType) {
    this.deps.catalogs.fail(provider, type);
    this.deps.onFailure?.({ provider, type });
  }
}
