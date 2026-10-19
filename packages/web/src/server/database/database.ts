import type { DatabaseSync } from "node:sqlite";

import { type Logger as DrizzleLogger } from "drizzle-orm/logger";
import { drizzle } from "drizzle-orm/node-sqlite";
import type { Logger } from "pino";

import type { Cradle } from "@/server/cradle";

import { relations } from "./schema";
import { openSqliteClient } from "./sqliteClient";

const wrapClient = (deps: Pick<Cradle, "logger">, client: DatabaseSync) =>
  drizzle({
    client,
    relations,
    logger: new PinoDrizzleLogger(deps.logger),
  });

export const getDatabase = (deps: Pick<Cradle, "logger">, file: string) =>
  wrapClient(deps, openSqliteClient(file));

export type Drizzle = ReturnType<typeof getDatabase>;
export type Transaction = Parameters<Parameters<Drizzle["transaction"]>[0]>[0];

declare global {
  var sharedDatabaseClients: Map<string, DatabaseSync> | undefined;
}

export const getSharedDatabase = (
  deps: Pick<Cradle, "logger">,
  file: string,
) => {
  if (globalThis.sharedDatabaseClients === undefined) {
    const clients = new Map<string, DatabaseSync>();
    globalThis.sharedDatabaseClients = clients;
    process.once("exit", () => {
      for (const client of clients.values()) {
        client.close();
      }
    });
  }

  let client = globalThis.sharedDatabaseClients.get(file);
  if (client === undefined) {
    client = openSqliteClient(file);
    globalThis.sharedDatabaseClients.set(file, client);
  }

  return wrapClient(deps, client);
};

class PinoDrizzleLogger implements DrizzleLogger {
  constructor(private logger: Logger) {}

  logQuery(query: string) {
    this.logger.trace({ query }, "Executed query");
  }
}
