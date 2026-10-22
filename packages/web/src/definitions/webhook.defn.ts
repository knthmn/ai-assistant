import * as z from "zod";

export const WEBHOOK_NAME_PATTERN = /^[a-z0-9][a-z0-9-]{0,39}$/;
export const WEBHOOK_PURPOSE_MAX_LENGTH = 500;
export const WEBHOOK_HANDLER_MAX_LENGTH = 20_000;
export const WEBHOOK_SECRET_MIN_LENGTH = 8;
export const WEBHOOK_SECRET_MAX_LENGTH = 1024;
export const WEBHOOKS_MAX = 100;

export const WEBHOOK_BODY_DEFAULT_BYTES = 1024 * 1024;
export const WEBHOOK_BODY_MIN_BYTES = 1024;
export const WEBHOOK_BODY_MAX_BYTES = 10 * 1024 * 1024;
export const WEBHOOK_RATE_DEFAULT_PER_HOUR = 60;
export const WEBHOOK_RATE_MAX_PER_HOUR = 3600;

export const webhookSecretSources = ["none", "agent", "user"] as const;
export const webhookSecretChoices = ["generate", "user", "none"] as const;
export type WebhookSecretChoice = (typeof webhookSecretChoices)[number];
export const WebhookSecretSource = z.enum(webhookSecretSources);
export type WebhookSecretSource = z.infer<typeof WebhookSecretSource>;

export const webhookRequestStates = [
  "pending",
  "queued",
  "delivered",
  "dropped",
] as const;
export type WebhookRequestState = (typeof webhookRequestStates)[number];

export const WebhookDto = z.object({
  id: z.string(),
  name: z.string(),
  purpose: z.string(),
  url: z.string(),
  secretSource: WebhookSecretSource,
  secretSet: z.boolean(),
  secretSetAt: z.date().nullable(),
  requestCount: z.int(),
  lastRequestAt: z.date().nullable(),
  createdAt: z.date(),
});
export type WebhookDto = z.infer<typeof WebhookDto>;

export const WebhookListDto = z.array(WebhookDto);
export type WebhookListDto = z.infer<typeof WebhookListDto>;

export const WebhookIdInput = z.object({ id: z.string().min(1) });
export type WebhookIdInput = z.infer<typeof WebhookIdInput>;

export const WebhookSecretInput = WebhookIdInput.extend({
  value: z.string().max(WEBHOOK_SECRET_MAX_LENGTH),
});
export type WebhookSecretInput = z.infer<typeof WebhookSecretInput>;

export const webhookSecretProblems = ["empty", "short", "long"] as const;
export type WebhookSecretProblem = (typeof webhookSecretProblems)[number];

export function findWebhookSecretProblem(
  value: string,
): WebhookSecretProblem | undefined {
  if (value.length === 0) return "empty";
  if (value.length < WEBHOOK_SECRET_MIN_LENGTH) return "short";
  if (value.length > WEBHOOK_SECRET_MAX_LENGTH) return "long";
  return undefined;
}
