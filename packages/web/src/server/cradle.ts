import type { EventPublisher } from "@orpc/server";
import type { Logger } from "pino";

import type { ActivityChangedEvent } from "@/definitions/activity.defn";
import type { ChatEventDto } from "@/definitions/message.defn";
import type { ThreadRef } from "@/definitions/thread.defn";
import type { AgentHarness } from "@/server/agent/agentHarness";
import type { Redactor } from "@/server/agent/redaction";
import type { BrowserReminder } from "@/server/browser/BrowserReminder";
import type { Config } from "@/server/config";
import type { Drizzle } from "@/server/database/database";
import type { ModelRuntime } from "@/server/models/ModelRuntime";
import type { OAuthHttp } from "@/server/oauth/oauthHttp";
import type { OAuthRuntime } from "@/server/oauth/OAuthRuntime";
import type { Paths } from "@/server/paths";
import type { ChatPresence } from "@/server/push/chatPresence";
import type { PushSenders } from "@/server/push/PushSender";
import type { VapidKeys } from "@/server/push/vapid";
import type { Sandbox } from "@/server/sandbox/Sandbox";
import type { SecretCipher } from "@/server/secrets/encryption";
import type { SecretRuntime } from "@/server/secrets/SecretRuntime";
import type { ActivityService } from "@/server/services/ActivityService";
import type { AgentLiveStatusService } from "@/server/services/AgentLiveStatusService";
import type { AssistantService } from "@/server/services/AssistantService";
import type { AuthService } from "@/server/services/AuthService";
import type { ConnectionService } from "@/server/services/ConnectionService";
import type { GmailPushService } from "@/server/services/GmailPushService";
import type { InstructionsService } from "@/server/services/InstructionsService";
import type { LinkPreviewService } from "@/server/services/LinkPreviewService";
import type { LinkService } from "@/server/services/LinkService";
import type { MediaService } from "@/server/services/MediaService";
import type { MemoryService } from "@/server/services/MemoryService";
import type { MessageService } from "@/server/services/MessageService";
import type { ModelSettingsService } from "@/server/services/ModelSettingsService";
import type { NotionPushService } from "@/server/services/NotionPushService";
import type { OAuthService } from "@/server/services/OAuthService";
import type { PushService } from "@/server/services/PushService";
import type { SandboxBrowserService } from "@/server/services/SandboxBrowserService";
import type { SecretService } from "@/server/services/SecretService";
import type { SkillService } from "@/server/services/SkillService";
import type { ThreadService } from "@/server/services/ThreadService";
import type { ThumbnailService } from "@/server/services/ThumbnailService";
import type { TimerService } from "@/server/services/TimerService";
import type { UploadService } from "@/server/services/UploadService";
import type { WatchCheckService } from "@/server/services/WatchCheckService";
import type { WatchDeliveryService } from "@/server/services/WatchDeliveryService";
import type { WatchService } from "@/server/services/WatchService";
import type { WebhookDeliveryService } from "@/server/services/WebhookDeliveryService";
import type { WebhookService } from "@/server/services/WebhookService";
import type { WebService } from "@/server/services/WebService";
import type { WebSettingsService } from "@/server/services/WebSettingsService";
import type { TimerScheduler } from "@/server/timers/TimerScheduler";
import type { PublicHttp } from "@/server/web/publicHttp";
import type { WebTransport } from "@/server/web/transport";

export type ChatSignal =
  | { type: "messageAdded" }
  | { type: "threads" }
  | { type: "status" }
  | { type: "updated"; messageId: string }
  | {
      type: "moved";
      messageIds: string[];
      from: ThreadRef[];
      to: ThreadRef;
    }
  | Extract<ChatEventDto, { type: "replyFailed" | "read" | "linkPreview" }>;

export type Cradle = {
  logger: Logger;
  paths: Paths;
  config: Config;
  database: Drizzle;
  agent: AgentHarness;
  modelRuntime: ModelRuntime;
  modelSettings: ModelSettingsService;
  sandbox: Pick<
    Sandbox,
    | "ensureRunning"
    | "hold"
    | "holdForViewer"
    | "awakeUntil"
    | "keepAwakeUntil"
    | "close"
    | "running"
    | "onStop"
    | "onRecovered"
    | "viewerOpen"
  >;
  chatEvents: EventPublisher<{ chat: ChatSignal }>;
  activityEvents: EventPublisher<{ activity: ActivityChangedEvent }>;
  chatPresence: ChatPresence;
  pushSenders: PushSenders;
  vapidKeys: VapidKeys;
  push: PushService;
  message: MessageService;
  media: MediaService;
  link: LinkService;
  linkPreview: LinkPreviewService;
  linkPreviewHttp: PublicHttp;
  thread: ThreadService;
  activity: ActivityService;
  memory: MemoryService;
  instructions: InstructionsService;
  skill: SkillService;
  webhook: WebhookService;
  webhookDelivery: WebhookDeliveryService;
  gmailPush: GmailPushService;
  notionPush: NotionPushService;
  watchCheck: WatchCheckService;
  watchDelivery: WatchDeliveryService;
  watch: WatchService;
  upload: UploadService;
  thumbnail: ThumbnailService;
  assistant: AssistantService;
  agentLiveStatus: AgentLiveStatusService;
  auth: AuthService;
  webSettings: WebSettingsService;
  web: WebService;
  webTransport: WebTransport;
  appOrigin: string;
  connections: ConnectionService;
  oauth: OAuthService;
  oauthRuntime: OAuthRuntime;
  oauthHttp: OAuthHttp;
  secretCipher: SecretCipher;
  secretRuntime: SecretRuntime;
  redactor: Redactor;
  secret: SecretService;
  browser: SandboxBrowserService;
  timer: TimerService;
  browserReminder: BrowserReminder;
  timerScheduler: Pick<TimerScheduler, "start" | "poke" | "close">;
};
