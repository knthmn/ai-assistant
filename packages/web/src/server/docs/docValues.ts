import {
  SECRET_VALUE_MAX_BYTES,
  SECRET_VALUE_MIN_LENGTH,
} from "@/definitions/secret.defn";
import {
  WEBHOOK_BODY_DEFAULT_BYTES,
  WEBHOOK_BODY_MAX_BYTES,
  WEBHOOK_RATE_DEFAULT_PER_HOUR,
  WEBHOOK_RATE_MAX_PER_HOUR,
} from "@/definitions/webhook.defn";
import { WEBHOOK_INPUT_BODY_MAX_CHARS } from "@/server/agent/webhookExtension";
import {
  SESSION_LIFETIME_MS,
  SETUP_TOKEN_LIFETIME_MS,
} from "@/server/auth/tokens";
import { configSchema } from "@/server/config";
import { FALLBACK_COOLDOWN_MS } from "@/server/models/fallback";
import { TIMERS_MAX } from "@/server/services/TimerService";
import {
  WEBHOOK_RETENTION_MS,
  WEBHOOK_TOKEN_BYTES,
} from "@/server/services/WebhookService";
import { TIMER_MIN_INTERVAL_MS } from "@/server/timers/schedule";
import { MAX_CONTENT_BYTES } from "@/server/web/extractPage";
import { FETCH_TIMEOUT_MS, MAX_BODY_BYTES } from "@/server/web/publicHttp";
import {
  HANDLER_MEMORY_LIMIT_BYTES,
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
  "models.fallbackCooldown": formatDuration(FALLBACK_COOLDOWN_MS),
  "sandbox.memory": `\`${sandboxDefaults.memory}\``,
  "sandbox.cpus": `\`${String(sandboxDefaults.cpus)}\``,
  "sandbox.diskSize": `\`${sandboxDefaults.diskSize}\``,
  "sandbox.allowSoftwareEmulation": `\`${String(sandboxDefaults.allowSoftwareEmulation)}\``,
  "sandbox.idleStop": formatDuration(sandboxDefaults.idleStopSeconds * 1000),
  "sandbox.browserIdleStop": formatDuration(
    sandboxDefaults.browserIdleStopSeconds * 1000,
  ),
  "sandbox.maxKeepAwake": formatDuration(
    sandboxDefaults.maxKeepAwakeMinutes * 60 * 1000,
  ),
  "secrets.valueMinLength": formatCount(SECRET_VALUE_MIN_LENGTH),
  "secrets.valueMaxSize": formatBytes(SECRET_VALUE_MAX_BYTES),
  "timers.max": formatCount(TIMERS_MAX),
  "timers.minInterval": formatDuration(TIMER_MIN_INTERVAL_MS),
  "web.fetchTimeout": formatDuration(FETCH_TIMEOUT_MS),
  "web.fetchDownloadLimit": formatBytes(MAX_BODY_BYTES),
  "web.fetchOutputLimit": formatBytes(MAX_CONTENT_BYTES),
  "webhooks.bodyDefault": formatBytes(WEBHOOK_BODY_DEFAULT_BYTES),
  "webhooks.bodyMax": formatBytes(WEBHOOK_BODY_MAX_BYTES),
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
