import { asClass, type NameAndRegistrationPair } from "awilix";

import { BrowserReminder } from "@/server/browser/BrowserReminder";
import type { Cradle } from "@/server/cradle";
import { ActivityService } from "@/server/services/ActivityService";
import { AgentLiveStatusService } from "@/server/services/AgentLiveStatusService";
import { AssistantService } from "@/server/services/AssistantService";
import { AuthService } from "@/server/services/AuthService";
import { InstructionsService } from "@/server/services/InstructionsService";
import { LinkPreviewService } from "@/server/services/LinkPreviewService";
import { LinkService } from "@/server/services/LinkService";
import { MediaService } from "@/server/services/MediaService";
import { MemoryService } from "@/server/services/MemoryService";
import { MessageService } from "@/server/services/MessageService";
import { ModelSettingsService } from "@/server/services/ModelSettingsService";
import { MoveSuggestionService } from "@/server/services/MoveSuggestionService";
import { OAuthService } from "@/server/services/OAuthService";
import { PushService } from "@/server/services/PushService";
import { SandboxBrowserService } from "@/server/services/SandboxBrowserService";
import { SecretService } from "@/server/services/SecretService";
import { SkillService } from "@/server/services/SkillService";
import { ThreadService } from "@/server/services/ThreadService";
import { ThumbnailService } from "@/server/services/ThumbnailService";
import { TimerService } from "@/server/services/TimerService";
import { UploadService } from "@/server/services/UploadService";
import { WebhookDeliveryService } from "@/server/services/WebhookDeliveryService";
import { WebhookService } from "@/server/services/WebhookService";
import { WebService } from "@/server/services/WebService";
import { WebSettingsService } from "@/server/services/WebSettingsService";

export const serviceRegistrations: NameAndRegistrationPair<Cradle> = {
  activity: asClass(ActivityService).singleton(),
  message: asClass(MessageService).singleton(),
  media: asClass(MediaService).singleton(),
  link: asClass(LinkService).singleton(),
  linkPreview: asClass(LinkPreviewService).singleton(),
  thread: asClass(ThreadService).singleton(),
  moveSuggestion: asClass(MoveSuggestionService).singleton(),
  push: asClass(PushService).singleton(),
  memory: asClass(MemoryService).singleton(),
  instructions: asClass(InstructionsService).singleton(),
  skill: asClass(SkillService).singleton(),
  webhook: asClass(WebhookService).singleton(),
  webhookDelivery: asClass(WebhookDeliveryService).singleton(),
  upload: asClass(UploadService).singleton(),
  thumbnail: asClass(ThumbnailService).singleton(),
  assistant: asClass(AssistantService).singleton(),
  agentLiveStatus: asClass(AgentLiveStatusService).singleton(),
  auth: asClass(AuthService).singleton(),
  modelSettings: asClass(ModelSettingsService).singleton(),
  webSettings: asClass(WebSettingsService).singleton(),
  web: asClass(WebService).singleton(),
  secret: asClass(SecretService).singleton(),
  oauth: asClass(OAuthService).singleton(),
  browser: asClass(SandboxBrowserService).singleton(),
  timer: asClass(TimerService).singleton(),
  browserReminder: asClass(BrowserReminder).singleton(),
};
