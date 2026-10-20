import { EventPublisher } from "@orpc/server";
import { asValue, createContainer, InjectionMode } from "awilix";
import { pino } from "pino";
import pinoPretty from "pino-pretty";

import type { ServerEnv } from "@/env";
import { getSharedAgentHarness } from "@/server/agent/agentHarness";
import { loadConfig } from "@/server/config";
import type { Cradle } from "@/server/cradle";
import { getSharedDatabase } from "@/server/database/database";
import { ensureDataDirectories, getPaths } from "@/server/paths";
import { createSandboxEnv } from "@/server/sandbox/env";
import { getSharedSandbox } from "@/server/sandbox/sharedSandbox";
import { serviceRegistrations } from "@/server/services/registrations";

export function prepareDataDirectory(env: Pick<ServerEnv, "DATA_DIR">) {
  const paths = getPaths(env.DATA_DIR);
  ensureDataDirectories(paths);
  const config = loadConfig(paths);

  return { paths, config };
}

export function createAppContainer(env: ServerEnv) {
  const container = createContainer<Cradle>({
    injectionMode: InjectionMode.PROXY,
    strict: true,
  });

  const logger = pino(
    { level: env.LOG_LEVEL ?? "info" },
    process.env["NODE_ENV"] === "development" ? pinoPretty() : undefined,
  );

  const { paths, config } = prepareDataDirectory(env);
  const sandbox = getSharedSandbox({ logger }, paths, config.sandbox);

  container.register({
    ...serviceRegistrations,
    logger: asValue(logger),
    paths: asValue(paths),
    config: asValue(config),
    database: asValue(getSharedDatabase({ logger }, paths.appDatabaseFile)),
    agent: asValue(
      getSharedAgentHarness(
        { logger, claudeCommand: env.CLAUDE_PATH ?? "claude" },
        paths,
        createSandboxEnv(sandbox),
      ),
    ),
    sandbox: asValue(sandbox),
    chatEvents: asValue(new EventPublisher()),
  });

  return container;
}
