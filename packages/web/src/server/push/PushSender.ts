import type { Logger } from "pino";
import webpush, { WebPushError } from "web-push";

import type { PushPayload } from "@/definitions/push.defn";
import type { VapidKeys } from "@/server/push/vapid";

const PUSH_TTL_SECONDS = 24 * 60 * 60;
const PUSH_TIMEOUT_MS = 10_000;

export type PushTarget = {
  endpoint: string;
  keys: { p256dh: string; auth: string } | null;
};

export type PushSendResult = "sent" | "gone" | "failed";

export type PushSendOptions = {
  urgency: "normal" | "high";
};

export type PushSender = (
  target: PushTarget,
  payload: PushPayload,
  options: PushSendOptions,
) => Promise<PushSendResult>;

export type PushSenders = { webpush: PushSender; fcm: PushSender | null };

export function createWebPushSender(options: {
  keys: VapidKeys;
  subject: string;
  logger: Logger;
}): PushSender {
  return async (target, payload, sendOptions) => {
    if (target.keys === null) return "failed";
    try {
      await webpush.sendNotification(
        { endpoint: target.endpoint, keys: target.keys },
        JSON.stringify(payload),
        {
          vapidDetails: {
            subject: options.subject,
            publicKey: options.keys.publicKey,
            privateKey: options.keys.privateKey,
          },
          TTL: PUSH_TTL_SECONDS,
          urgency: sendOptions.urgency,
          timeout: PUSH_TIMEOUT_MS,
        },
      );
      return "sent";
    } catch (error) {
      const host = endpointHost(target.endpoint);
      if (
        error instanceof WebPushError &&
        (error.statusCode === 404 || error.statusCode === 410)
      ) {
        options.logger.info({ host }, "The push subscription is gone");
        return "gone";
      }
      options.logger.warn(
        {
          host,
          status: error instanceof WebPushError ? error.statusCode : undefined,
          error: error instanceof Error ? error.message : String(error),
        },
        "Could not send a push notification",
      );
      return "failed";
    }
  };
}

function endpointHost(endpoint: string): string {
  try {
    return new URL(endpoint).host;
  } catch {
    return "invalid";
  }
}
