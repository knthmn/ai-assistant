import process from "node:process";

import { drizzle } from "drizzle-orm/node-sqlite";

import { openSqliteClient } from "../database/sqliteClient.ts";
import { getPaths } from "../paths.ts";
import {
  createSetupToken,
  revokeAll,
  SETUP_TOKEN_LIFETIME_MS,
} from "./tokens.ts";

const [command, ...flags] = process.argv.slice(2);
const dataDir = process.env["DATA_DIR"];
const origin = process.env["VITE_ORIGIN"];
if (dataDir === undefined || dataDir === "") {
  throw new Error("DATA_DIR must be set");
}

const client = openSqliteClient(getPaths(dataDir).appDatabaseFile);
const database = drizzle({ client });

function print(line: string) {
  process.stdout.write(`${line}\n`);
}

try {
  if (command === "add") {
    if (origin === undefined || origin === "") {
      throw new Error("VITE_ORIGIN must be set");
    }
    const token = createSetupToken(database);
    const minutes = SETUP_TOKEN_LIFETIME_MS / 60_000;
    print(`Open this link within ${String(minutes)} minutes to add a passkey:`);
    print(`${new URL("/setup", origin).href}#token=${token}`);
  } else if (command === "revoke") {
    const result = revokeAll(database, {
      passkeys: flags.includes("--passkeys"),
    });
    print(
      `Deleted ${String(result.sessions)} sessions, ${String(result.setupTokens)} setup links and ${String(result.passkeys)} passkeys.`,
    );
  } else {
    throw new Error("Usage: passkeyCli.ts add | revoke [--passkeys]");
  }
} finally {
  client.close();
}
