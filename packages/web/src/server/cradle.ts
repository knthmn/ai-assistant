import type { Logger } from "pino";

import type { AgentHarness } from "@/server/agent/agentHarness";
import type { Config } from "@/server/config";
import type { Drizzle } from "@/server/database/database";
import type { Paths } from "@/server/paths";
import type { AssistantService } from "@/server/services/AssistantService";
import type { MessageService } from "@/server/services/MessageService";

export type Cradle = {
  logger: Logger;
  paths: Paths;
  config: Config;
  database: Drizzle;
  agent: AgentHarness;
  message: MessageService;
  assistant: AssistantService;
};
