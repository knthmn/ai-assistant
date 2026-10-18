import type { Logger } from "pino";

import type { Config } from "@/server/config";
import type { Drizzle } from "@/server/database/database";
import type { Paths } from "@/server/paths";

export type Cradle = {
  logger: Logger;
  paths: Paths;
  config: Config;
  database: Drizzle;
};
