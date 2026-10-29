import { readFileSync } from "node:fs";

import { importPKCS8, SignJWT } from "jose";
import type { Logger } from "pino";
import * as z from "zod";

import { PUSH_CHANNELS } from "@/definitions/push.defn";
import type { Paths } from "@/server/paths";
import type { PushSender } from "@/server/push/PushSender";

const TOKEN_URL = "https://oauth2.googleapis.com/token";
const FCM_SCOPE = "https://www.googleapis.com/auth/firebase.messaging";
const TOKEN_LIFETIME_SECONDS = 3600;
const TOKEN_REFRESH_MARGIN_MS = 60_000;
const FCM_TIMEOUT_MS = 10_000;
const FCM_TTL = "86400s";
const GONE_ERROR_CODES = new Set(["UNREGISTERED", "SENDER_ID_MISMATCH"]);

const FcmServiceAccountFile = z.object({
  project_id: z.string().min(1),
  client_email: z.string().min(1),
  private_key: z.string().min(1),
});

export type FcmServiceAccount = z.infer<typeof FcmServiceAccountFile>;

const TokenResponse = z.object({
  access_token: z.string().min(1),
  expires_in: z.number().positive(),
});

const FcmErrorResponse = z.object({
  error: z.object({
    status: z.string().optional(),
    details: z
      .array(z.object({ errorCode: z.string().optional() }).loose())
      .optional(),
  }),
});

export function loadFcmServiceAccount(
  paths: Pick<Paths, "fcmServiceAccountFile">,
): FcmServiceAccount | null {
  const file = paths.fcmServiceAccountFile;
  let text: string;
  try {
    text = readFileSync(file, "utf8");
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") {
      return null;
    }
    throw error;
  }
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch (error) {
    throw new Error(`FCM service account file ${file} is not valid JSON`, {
      cause: error,
    });
  }
  const parsed = FcmServiceAccountFile.safeParse(value);
  if (!parsed.success) {
    throw new Error(`FCM service account file ${file} is invalid`);
  }
  return parsed.data;
}

export function createFcmSender(options: {
  account: FcmServiceAccount;
  logger: Logger;
  fetch?: typeof fetch;
  now?: () => number;
}): PushSender {
  const doFetch = options.fetch ?? fetch;
  const now = options.now ?? Date.now;
  const sendUrl = `https://fcm.googleapis.com/v1/projects/${encodeURIComponent(options.account.project_id)}/messages:send`;
  let cached: { token: string; expiresAt: number } | undefined;
  let pending: Promise<string> | undefined;

  async function fetchAccessToken(): Promise<string> {
    const issuedAt = Math.floor(now() / 1000);
    const key = await importPKCS8(options.account.private_key, "RS256");
    const assertion = await new SignJWT({ scope: FCM_SCOPE })
      .setProtectedHeader({ alg: "RS256", typ: "JWT" })
      .setIssuer(options.account.client_email)
      .setAudience(TOKEN_URL)
      .setIssuedAt(issuedAt)
      .setExpirationTime(issuedAt + TOKEN_LIFETIME_SECONDS)
      .sign(key);
    const response = await doFetch(TOKEN_URL, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
        assertion,
      }),
      signal: AbortSignal.timeout(FCM_TIMEOUT_MS),
    });
    if (!response.ok) {
      throw new Error(
        `The FCM access token request failed with status ${String(response.status)}`,
      );
    }
    const body = TokenResponse.parse(await response.json());
    cached = {
      token: body.access_token,
      expiresAt: now() + body.expires_in * 1000 - TOKEN_REFRESH_MARGIN_MS,
    };
    return body.access_token;
  }

  function accessToken(): Promise<string> {
    if (cached !== undefined && cached.expiresAt > now()) {
      return Promise.resolve(cached.token);
    }
    pending ??= fetchAccessToken().finally(() => {
      pending = undefined;
    });
    return pending;
  }

  return async (target, payload, sendOptions) => {
    try {
      const token = await accessToken();
      const response = await doFetch(sendUrl, {
        method: "POST",
        headers: {
          authorization: `Bearer ${token}`,
          "content-type": "application/json",
        },
        body: JSON.stringify({
          message: {
            token: target.endpoint,
            notification: { title: payload.title, body: payload.body },
            data: { url: payload.url, tag: payload.tag },
            android: {
              priority: sendOptions.urgency === "high" ? "high" : "normal",
              ttl: FCM_TTL,
              notification: {
                tag: payload.tag,
                channel_id: payload.silent
                  ? PUSH_CHANNELS.normal
                  : PUSH_CHANNELS.attention,
              },
            },
          },
        }),
        signal: AbortSignal.timeout(FCM_TIMEOUT_MS),
      });
      if (response.ok) return "sent";
      if (response.status === 401) cached = undefined;
      const errorCode = await fcmErrorCode(response);
      if (errorCode !== undefined && GONE_ERROR_CODES.has(errorCode)) {
        options.logger.info({ errorCode }, "The FCM registration is gone");
        return "gone";
      }
      options.logger.warn(
        { status: response.status, errorCode },
        "Could not send an FCM notification",
      );
      return "failed";
    } catch (error) {
      options.logger.warn(
        { error: error instanceof Error ? error.message : String(error) },
        "Could not send an FCM notification",
      );
      return "failed";
    }
  };
}

async function fcmErrorCode(response: Response): Promise<string | undefined> {
  try {
    const parsed = FcmErrorResponse.safeParse(await response.json());
    if (!parsed.success) return undefined;
    return (
      parsed.data.error.details?.find((detail) => detail.errorCode)
        ?.errorCode ?? parsed.data.error.status
    );
  } catch {
    return undefined;
  }
}
