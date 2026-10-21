import type { EventPublisher } from "@orpc/server";
import type { Logger } from "pino";

import type { ChatEventDto } from "@/definitions/message.defn";
import type { AgentHarness } from "@/server/agent/agentHarness";
import type { Config } from "@/server/config";
import type { Drizzle } from "@/server/database/database";
import type { Paths } from "@/server/paths";
import type { Sandbox } from "@/server/sandbox/Sandbox";
import type { AssistantService } from "@/server/services/AssistantService";
import type { AuthService } from "@/server/services/AuthService";
import type { MessageService } from "@/server/services/MessageService";
import type { UploadService } from "@/server/services/UploadService";

export type ChatSignal =
  | { type: "messageAdded" }
  | Exclude<ChatEventDto, { type: "message" }>;

export type Cradle = {
  logger: Logger;
  paths: Paths;
  config: Config;
  database: Drizzle;
  agent: AgentHarness;
  sandbox: Pick<Sandbox, "hold" | "close">;
  chatEvents: EventPublisher<{ chat: ChatSignal }>;
  message: MessageService;
  upload: UploadService;
  assistant: AssistantService;
  auth: AuthService;
};
