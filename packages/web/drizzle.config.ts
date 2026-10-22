import process from "node:process";

import { defineConfig } from "drizzle-kit";

import { ensureDataDirectories, getPaths } from "./src/server/paths";

const dataDir = process.env["DATA_DIR"];
if (dataDir === undefined || dataDir === "") {
  throw new Error("DATA_DIR must be set to run drizzle-kit");
}

const paths = getPaths(dataDir);
ensureDataDirectories(paths);

export default defineConfig({
  schema: [
    "./src/server/database/schema.ts",
    "./src/server/database/*.schema.ts",
  ],
  dialect: "sqlite",
  tablesFilter: ["!*_fts", "!*_fts_*"],
  dbCredentials: {
    url: paths.appDatabaseFile,
  },
});
