import type { Api, Model, Provider } from "@earendil-works/pi-ai";

import { claudeCodeProvider as vendoredClaudeCodeProvider } from "@/server/vendor/pi-claude-code/factory";
import {
  type ClaudeCatalogRoute,
  getBundledClaudeCatalogRoutes,
} from "@/server/vendor/pi-claude-code/model-catalog";

export const CLAUDE_CODE_PROVIDER = "claude-code";

export type ClaudeCodeRuntime = {
  command: string;
  configDir: string;
};

const HINTS = {
  install:
    "Claude Code is not installed on the server. Install it, or set CLAUDE_PATH to the claude program.",
  login: "Claude has no usable sign-in. Sign in again in Settings.",
  route: "Claude Code does not list this model. Choose another in Settings.",
};

export type BundledClaudeRoute = {
  route: ClaudeCatalogRoute;
  alias: string | null;
};

export const bundledClaudeRoutes: ReadonlyMap<string, BundledClaudeRoute> =
  new Map(
    Object.entries(getBundledClaudeCatalogRoutes()).map(([id, route]) => [
      id,
      {
        route: { ...route, value: route.resolvedModel },
        alias: route.value === route.resolvedModel ? null : route.value,
      },
    ]),
  );

export function claudeCodeProvider(
  runtime: ClaudeCodeRuntime,
  route: (model: Model<Api>) => ClaudeCatalogRoute | undefined = (model) =>
    bundledClaudeRoutes.get(model.id)?.route,
): Provider {
  return vendoredClaudeCodeProvider({
    id: CLAUDE_CODE_PROVIDER,
    name: "Claude (Claude Code)",
    command: runtime.command,
    configDir: runtime.configDir,
    route,
    hints: HINTS,
  });
}
