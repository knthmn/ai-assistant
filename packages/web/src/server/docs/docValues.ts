import {
  FILE_MAX_BYTES,
  FILES_PER_MESSAGE_MAX,
  TEXT_PREVIEW_MAX_BYTES,
} from "@/definitions/attachment.defn";
import { INSTRUCTIONS_MAX_LENGTH } from "@/definitions/instructions.defn";
import { NOTE_CONTENT_MAX_LENGTH } from "@/definitions/memory.defn";
import {
  MESSAGE_EDIT_WINDOW_MS,
  MESSAGE_SEARCH_LIMIT,
  QUOTE_EXCERPT_MAX_LENGTH,
} from "@/definitions/message.defn";
import {
  ENDPOINT_CONTEXT_WINDOW_MAX,
  ENDPOINT_CONTEXT_WINDOW_MIN,
  ENDPOINT_DEFAULT_CONTEXT_WINDOW,
  ENDPOINT_DEFAULT_MAX_TOKENS,
  ENDPOINT_MODELS_MAX,
  ENDPOINTS_MAX,
} from "@/definitions/models.defn";
import {
  OAUTH_MAX_API_HOSTS,
  OAUTH_MAX_DECLARATION_BYTES,
  OAUTH_MAX_SCOPES,
} from "@/definitions/oauth.defn";
import {
  SECRET_VALUE_MAX_BYTES,
  SECRET_VALUE_MIN_LENGTH,
} from "@/definitions/secret.defn";
import {
  SKILL_DESCRIPTION_MAX_LENGTH,
  SKILL_FILE_MAX_BYTES,
  SKILL_NAME_MAX_LENGTH,
} from "@/definitions/skill.defn";
import { THREAD_TITLE_MAX_LENGTH } from "@/definitions/thread.defn";
import { TIMER_NOTE_MAX_LENGTH } from "@/definitions/timer.defn";
import {
  NOTION_SETUP_MS,
  NOTION_RETRY_MS,
  WATCH_CHECK_INTERVAL_MS,
  WATCH_FILTER_VALUES_MAX,
  WATCH_FOLDERS_MAX,
  WATCH_INSTRUCTION_MAX_LENGTH,
  WATCHES_MAX,
} from "@/definitions/watch.defn";
import {
  WEBHOOK_BODY_DEFAULT_BYTES,
  WEBHOOK_BODY_MAX_BYTES,
  WEBHOOK_BODY_MIN_BYTES,
  WEBHOOK_RATE_DEFAULT_PER_HOUR,
  WEBHOOK_RATE_MAX_PER_HOUR,
  WEBHOOK_SECRET_MIN_LENGTH,
  WEBHOOKS_MAX,
} from "@/definitions/webhook.defn";
import {
  AGENTS_SECTION_MAX,
  PEEK_ANSWER_MAX_LENGTH,
  PEEK_ARGUMENTS_MAX_LENGTH,
  PEEK_DEFAULT_COUNT,
  PEEK_MAX_COUNT,
} from "@/server/agent/agentsExtension";
import { LIVE_STATUS_STEPS_MAX } from "@/server/agent/liveStatusExtension";
import { THREADS_SECTION_MAX } from "@/server/agent/threadsExtension";
import { WEBHOOK_INPUT_BODY_MAX_CHARS } from "@/server/agent/webhookExtension";
import {
  SESSION_LIFETIME_MS,
  SETUP_TOKEN_LIFETIME_MS,
} from "@/server/auth/tokens";
import { BROWSER_REMINDER_MS } from "@/server/browser/BrowserReminder";
import { SESSION_CHECK_MS } from "@/server/browser/viewerSocket";
import { configSchema, MAX_KEEP_AWAKE_MINUTES_LIMIT } from "@/server/config";
import {
  maxAttachmentBytes,
  maxAttachmentCount,
} from "@/server/connections/clients/contracts";
import {
  maxExportBytes,
  previewLength,
} from "@/server/connections/clients/googleDrive";
import { directFileLimit } from "@/server/connections/clients/outlookApi";
import {
  LINK_PREVIEW_HTML_MAX_BYTES,
  LINK_PREVIEW_TIMEOUT_MS,
} from "@/server/linkPreviews/fetchPreview";
import {
  PREVIEW_IMAGE_MAX_BYTES,
  PREVIEW_IMAGE_MAX_INPUT_PIXELS,
  PREVIEW_IMAGE_MAX_WIDTH,
} from "@/server/linkPreviews/previewImage";
import {
  MODEL_LIST_MAX_BYTES,
  MODEL_LIST_TIMEOUT_MS,
} from "@/server/models/endpointModelList";
import {
  CONTEXT_BUDGET_TOKENS,
  FALLBACK_COOLDOWN_MS,
} from "@/server/models/tiers";
import {
  HEALTH_INTERVAL_MS,
  HEALTH_TIMEOUT_MS,
} from "@/server/sandbox/Sandbox";
import { KEY_BYTES } from "@/server/secrets/encryption";
import { SECRET_HOSTS_MAX } from "@/server/secrets/hosts";
import { LINK_PREVIEW_RETRY_AFTER_MS } from "@/server/services/LinkPreviewService";
import {
  OAUTH_MAX_ACCOUNTS,
  OAUTH_MAX_INTEGRATIONS,
} from "@/server/services/OAuthService";
import { SECRETS_MAX } from "@/server/services/SecretService";
import {
  TIMER_LATE_AFTER_MS,
  TIMERS_MAX,
} from "@/server/services/TimerService";
import {
  WEBHOOK_RETENTION_MS,
  WEBHOOK_TOKEN_BYTES,
} from "@/server/services/WebhookService";
import { SKILLS_SCANNED_MAX } from "@/server/skills/skillFiles";
import { TIMER_MIN_INTERVAL_MS } from "@/server/timers/schedule";
import {
  THUMBNAIL_MAX_INPUT_PIXELS,
  THUMBNAIL_MAX_SIDE,
} from "@/server/uploads/thumbnail";
import { MAX_CONTENT_BYTES } from "@/server/web/extractPage";
import { FETCH_TIMEOUT_MS, MAX_BODY_BYTES } from "@/server/web/publicHttp";
import {
  HANDLER_MEMORY_LIMIT_BYTES,
  HANDLER_NOTE_MAX_LENGTH,
  HANDLER_RESPONSE_BODY_MAX_BYTES,
  HANDLER_TIME_LIMIT_MS,
  RESERVED_RESPONSE_HEADERS,
} from "@/server/webhooks/handlerRunner";
import { FORCED_HEADERS } from "@/server/webhooks/webhookResponse";

const DURATION_UNITS = [
  ["day", 24 * 60 * 60 * 1000],
  ["hour", 60 * 60 * 1000],
  ["minute", 60 * 1000],
  ["second", 1000],
] as const;

function formatDuration(ms: number): string {
  for (const [unit, size] of DURATION_UNITS) {
    if (ms >= size && ms % size === 0) return plural(ms / size, unit);
  }
  return plural(ms, "millisecond");
}

function formatBytes(bytes: number): string {
  if (bytes >= 1024 * 1024 && bytes % (1024 * 1024) === 0) {
    return `${formatCount(bytes / (1024 * 1024))} MiB`;
  }
  if (bytes >= 1024 && bytes % 1024 === 0) {
    return `${formatCount(bytes / 1024)} KiB`;
  }
  return plural(bytes, "byte");
}

function formatCount(value: number): string {
  return value.toLocaleString("en-US");
}

function codeList(values: readonly string[]): string {
  const items = values.map((value) => `\`${value}\``);
  return items.length < 2
    ? items.join("")
    : `${items.slice(0, -1).join(", ")} and ${items.at(-1) ?? ""}`;
}

function plural(value: number, unit: string): string {
  return `${formatCount(value)} ${unit}${value === 1 ? "" : "s"}`;
}

const sandboxDefaults = configSchema.parse({}).sandbox;

export const docValues: Readonly<Record<string, string>> = {
  "auth.sessionLifetime": formatDuration(SESSION_LIFETIME_MS),
  "auth.setupLinkLifetime": formatDuration(SETUP_TOKEN_LIFETIME_MS),
  "browser.reminder": formatDuration(BROWSER_REMINDER_MS),
  "browser.viewerSessionCheck": formatDuration(SESSION_CHECK_MS),
  "connections.directFiles": formatBytes(directFileLimit),
  "connections.preview": formatCount(previewLength),
  "connections.docsExport": formatBytes(maxExportBytes),
  "connections.fileCount": String(maxAttachmentCount),
  "watches.notionSetup": formatDuration(NOTION_SETUP_MS),
  "watches.notionRetry": formatDuration(NOTION_RETRY_MS),
  "watches.max": formatCount(WATCHES_MAX),
  "watches.interval": formatDuration(WATCH_CHECK_INTERVAL_MS),
  "watches.instructionMaxLength": formatCount(WATCH_INSTRUCTION_MAX_LENGTH),
  "watches.foldersMax": formatCount(WATCH_FOLDERS_MAX),
  "watches.filterValuesMax": formatCount(WATCH_FILTER_VALUES_MAX),
  "connections.files": formatBytes(maxAttachmentBytes),
  "files.maxSize": formatBytes(FILE_MAX_BYTES),
  "files.perMessage": formatCount(FILES_PER_MESSAGE_MAX),
  "files.textPreviewMax": formatBytes(TEXT_PREVIEW_MAX_BYTES),
  "files.thumbnailMaxSide": `${formatCount(THUMBNAIL_MAX_SIDE)} px`,
  "files.thumbnailMaxPixels": `${formatCount(THUMBNAIL_MAX_INPUT_PIXELS / 1_000_000)} million`,
  "linkPreviews.timeout": formatDuration(LINK_PREVIEW_TIMEOUT_MS),
  "linkPreviews.htmlMax": formatBytes(LINK_PREVIEW_HTML_MAX_BYTES),
  "linkPreviews.imageMax": formatBytes(PREVIEW_IMAGE_MAX_BYTES),
  "linkPreviews.imageMaxPixels": `${formatCount(PREVIEW_IMAGE_MAX_INPUT_PIXELS / 1_000_000)} million`,
  "linkPreviews.imageWidth": `${formatCount(PREVIEW_IMAGE_MAX_WIDTH)} px`,
  "linkPreviews.retryAfter": formatDuration(LINK_PREVIEW_RETRY_AFTER_MS),
  "instructions.maxLength": formatCount(INSTRUCTIONS_MAX_LENGTH),
  "memory.noteMaxLength": formatCount(NOTE_CONTENT_MAX_LENGTH),
  "chat.quoteMaxLength": formatCount(QUOTE_EXCERPT_MAX_LENGTH),
  "chat.searchLimit": formatCount(MESSAGE_SEARCH_LIMIT),
  "chat.editWindow": formatDuration(MESSAGE_EDIT_WINDOW_MS),
  "models.contextBudget": formatCount(CONTEXT_BUDGET_TOKENS),
  "models.fallbackCooldown": formatDuration(FALLBACK_COOLDOWN_MS),
  "models.endpointsMax": formatCount(ENDPOINTS_MAX),
  "models.endpointModelsMax": formatCount(ENDPOINT_MODELS_MAX),
  "models.endpointContextMin": formatCount(ENDPOINT_CONTEXT_WINDOW_MIN),
  "models.endpointContextMax": formatCount(ENDPOINT_CONTEXT_WINDOW_MAX),
  "models.endpointDefaultContext": formatCount(ENDPOINT_DEFAULT_CONTEXT_WINDOW),
  "models.endpointDefaultMaxTokens": formatCount(ENDPOINT_DEFAULT_MAX_TOKENS),
  "models.endpointListTimeout": formatDuration(MODEL_LIST_TIMEOUT_MS),
  "models.endpointListMaxSize": formatBytes(MODEL_LIST_MAX_BYTES),
  "oauth.integrationsMax": formatCount(OAUTH_MAX_INTEGRATIONS),
  "oauth.accountsMax": formatCount(OAUTH_MAX_ACCOUNTS),
  "oauth.scopesMax": formatCount(OAUTH_MAX_SCOPES),
  "oauth.apiHostsMax": formatCount(OAUTH_MAX_API_HOSTS),
  "oauth.declarationMaxSize": formatBytes(OAUTH_MAX_DECLARATION_BYTES),
  "sandbox.memory": `\`${sandboxDefaults.memory}\``,
  "sandbox.cpus": `\`${String(sandboxDefaults.cpus)}\``,
  "sandbox.diskSize": `\`${sandboxDefaults.diskSize}\``,
  "sandbox.allowSoftwareEmulation": `\`${String(sandboxDefaults.allowSoftwareEmulation)}\``,
  "sandbox.allowedInternalHosts": `\`${JSON.stringify(sandboxDefaults.allowedInternalHosts)}\``,
  "sandbox.idleStop": formatDuration(sandboxDefaults.idleStopSeconds * 1000),
  "sandbox.healthCheck": formatDuration(HEALTH_INTERVAL_MS),
  "sandbox.healthTimeout": formatDuration(HEALTH_TIMEOUT_MS),
  "sandbox.maxKeepAwake": formatDuration(
    sandboxDefaults.maxKeepAwakeMinutes * 60 * 1000,
  ),
  "sandbox.maxKeepAwakeLimit": `${formatCount(MAX_KEEP_AWAKE_MINUTES_LIMIT)} (${formatDuration(MAX_KEEP_AWAKE_MINUTES_LIMIT * 60 * 1000)})`,
  "secrets.encryptionKeyBytes": formatCount(KEY_BYTES),
  "secrets.valueMinLength": formatCount(SECRET_VALUE_MIN_LENGTH),
  "secrets.valueMaxSize": formatBytes(SECRET_VALUE_MAX_BYTES),
  "secrets.max": formatCount(SECRETS_MAX),
  "secrets.hostsMax": formatCount(SECRET_HOSTS_MAX),
  "skills.nameMaxLength": formatCount(SKILL_NAME_MAX_LENGTH),
  "skills.descriptionMaxLength": formatCount(SKILL_DESCRIPTION_MAX_LENGTH),
  "skills.fileMaxSize": formatBytes(SKILL_FILE_MAX_BYTES),
  "skills.scannedMax": formatCount(SKILLS_SCANNED_MAX),
  "agents.sectionMax": formatCount(AGENTS_SECTION_MAX),
  "agents.stepsShown": formatCount(LIVE_STATUS_STEPS_MAX),
  "agents.peekDefault": formatCount(PEEK_DEFAULT_COUNT),
  "agents.peekMax": formatCount(PEEK_MAX_COUNT),
  "agents.peekArgumentsMax": formatCount(PEEK_ARGUMENTS_MAX_LENGTH),
  "agents.peekAnswerMax": formatCount(PEEK_ANSWER_MAX_LENGTH),
  "threads.promptMax": formatCount(THREADS_SECTION_MAX),
  "threads.titleMaxLength": formatCount(THREAD_TITLE_MAX_LENGTH),
  "timers.max": formatCount(TIMERS_MAX),
  "timers.noteMaxLength": formatCount(TIMER_NOTE_MAX_LENGTH),
  "timers.lateAfter": formatDuration(TIMER_LATE_AFTER_MS),
  "timers.minInterval": formatDuration(TIMER_MIN_INTERVAL_MS),
  "web.fetchTimeout": formatDuration(FETCH_TIMEOUT_MS),
  "web.fetchDownloadLimit": formatBytes(MAX_BODY_BYTES),
  "web.fetchOutputLimit": formatBytes(MAX_CONTENT_BYTES),
  "webhooks.bodyDefault": formatBytes(WEBHOOK_BODY_DEFAULT_BYTES),
  "webhooks.bodyMax": formatBytes(WEBHOOK_BODY_MAX_BYTES),
  "webhooks.bodyMin": formatBytes(WEBHOOK_BODY_MIN_BYTES),
  "webhooks.max": formatCount(WEBHOOKS_MAX),
  "webhooks.noteMaxLength": formatCount(HANDLER_NOTE_MAX_LENGTH),
  "webhooks.responseBodyMax": formatBytes(HANDLER_RESPONSE_BODY_MAX_BYTES),
  "webhooks.secretMinLength": formatCount(WEBHOOK_SECRET_MIN_LENGTH),
  "webhooks.rateDefault": formatCount(WEBHOOK_RATE_DEFAULT_PER_HOUR),
  "webhooks.rateMax": formatCount(WEBHOOK_RATE_MAX_PER_HOUR),
  "webhooks.retention": formatDuration(WEBHOOK_RETENTION_MS),
  "webhooks.inputBodyMax": formatCount(WEBHOOK_INPUT_BODY_MAX_CHARS),
  "webhooks.handlerTimeLimit": formatDuration(HANDLER_TIME_LIMIT_MS),
  "webhooks.handlerMemoryLimit": formatBytes(HANDLER_MEMORY_LIMIT_BYTES),
  "webhooks.reservedHeaders": codeList(RESERVED_RESPONSE_HEADERS),
  "webhooks.forcedHeaders": codeList(
    Object.entries(FORCED_HEADERS).map(([name, value]) => `${name}: ${value}`),
  ),
  "webhooks.tokenBytes": formatCount(WEBHOOK_TOKEN_BYTES),
};
