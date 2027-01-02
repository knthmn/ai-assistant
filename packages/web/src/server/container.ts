import { EventPublisher } from "@orpc/server";
import { asValue, createContainer, InjectionMode } from "awilix";
import { pino } from "pino";
import pinoPretty from "pino-pretty";

import type { ServerEnv } from "@/env";
import { getSharedAgentHarness } from "@/server/agent/agentHarness";
import { createRedactor } from "@/server/agent/redaction";
import { loadConfig } from "@/server/config";
import type { Cradle } from "@/server/cradle";
import { getSharedDatabase } from "@/server/database/database";
import { ensureSearchIndexes } from "@/server/database/searchIndex";
import { installBundledDocsOnce } from "@/server/docs/installDocs";
import { LINK_PREVIEW_TIMEOUT_MS } from "@/server/linkPreviews/fetchPreview";
import { getSharedModelRuntime } from "@/server/models/ModelRuntime";
import { tierModel } from "@/server/models/tiers";
import { createOAuthHttp } from "@/server/oauth/oauthHttp";
import { getSharedOAuthRuntime } from "@/server/oauth/OAuthRuntime";
import { ensureDataDirectories, getPaths, type Paths } from "@/server/paths";
import { getSharedChatPresence } from "@/server/push/chatPresence";
import { createFcmSender, loadFcmServiceAccount } from "@/server/push/fcm";
import { createWebPushSender } from "@/server/push/PushSender";
import { loadVapidKeys, vapidSubject } from "@/server/push/vapid";
import { createSandboxEnv } from "@/server/sandbox/env";
import { installBundledGuestFilesOnce } from "@/server/sandbox/guestFiles";
import { getSharedSandbox } from "@/server/sandbox/sharedSandbox";
import {
  createSecretCipher,
  parseEncryptionKey,
  SecretDecryptionError,
} from "@/server/secrets/encryption";
import { getSharedSecretRuntime } from "@/server/secrets/SecretRuntime";
import { serviceRegistrations } from "@/server/services/registrations";
import { getSharedTimerScheduler } from "@/server/timers/TimerScheduler";
import { upgradeWatchFolders } from "@/server/watches/store";
import { createPublicHttp } from "@/server/web/publicHttp";
import { searchWeb } from "@/server/web/search";

export function prepareDataDirectory(env: Pick<ServerEnv, "DATA_DIR">) {
  const paths = getPaths(env.DATA_DIR);
  ensureDataDirectories(paths);
  const config = loadConfig(paths);
  installBundledDocsOnce(paths.docs);
  installBundledGuestFilesOnce(paths.appBin);

  return { paths, config };
}

export function openAppDatabase(
  deps: Pick<Cradle, "logger">,
  paths: Pick<Paths, "appDatabaseFile">,
) {
  const database = getSharedDatabase(deps, paths.appDatabaseFile);
  ensureSearchIndexes(database.$client);
  upgradeWatchFolders(database);
  return database;
}

export function createAppContainer(env: ServerEnv) {
  const container = createContainer<Cradle>({
    injectionMode: InjectionMode.PROXY,
    strict: true,
  });

  const logger = pino(
    { level: env.LOG_LEVEL ?? "info" },
    process.env["NODE_ENV"] === "development" ? pinoPretty() : undefined,
  );

  const { paths, config } = prepareDataDirectory(env);
  const encryptionKey = parseEncryptionKey(env.SECRETS_ENCRYPTION_KEY);
  if (encryptionKey === undefined) {
    throw new Error(
      "SECRETS_ENCRYPTION_KEY must be a base64-encoded 32-byte key",
    );
  }
  const database = openAppDatabase({ logger }, paths);
  const secretRuntime = getSharedSecretRuntime(paths.root);
  const redactor = createRedactor(secretRuntime);
  const secretCipher = createSecretCipher(encryptionKey);
  const oauthHttp = createOAuthHttp({ origin: env.ORIGIN });
  const vapidKeys = loadVapidKeys(paths);
  const fcmAccount = loadFcmServiceAccount(paths);
  const oauthRuntime = getSharedOAuthRuntime(paths.root, {
    database,
    secretCipher,
    secretRuntime,
    oauthHttp,
  });
  const modelRuntime = getSharedModelRuntime(paths, {
    claudeCommand: env.CLAUDE_PATH ?? "claude",
    onCatalogFailure: ({ provider, type }) => {
      // bearer:disable javascript_lang_logger_leak
      logger.warn({ provider, type }, "The model catalog refresh failed");
    },
    onFallback: (event) => {
      // bearer:disable javascript_lang_logger_leak
      logger.warn(
        {
          tier: event.tier,
          primary: event.primary,
          fallback: event.fallback,
          error: redactor.redact(event.error),
          until: new Date(event.until).toISOString(),
        },
        "The primary model of a tier failed; the tier uses its fallback model",
      );
    },
  });
  const sandbox = getSharedSandbox(
    { logger },
    paths,
    config.sandbox,
    secretRuntime,
    env.ORIGIN,
  );

  container.register({
    ...serviceRegistrations,
    logger: asValue(logger),
    paths: asValue(paths),
    config: asValue(config),
    database: asValue(database),
    agent: asValue(
      getSharedAgentHarness(
        { logger },
        paths,
        modelRuntime.agentModels,
        () => tierModel("assistant"),
        createSandboxEnv(sandbox),
        redactor,
      ),
    ),
    modelRuntime: asValue(modelRuntime),
    sandbox: asValue(sandbox),
    webTransport: asValue({
      search: searchWeb,
      fetch: createPublicHttp({ origin: env.ORIGIN }),
    }),
    linkPreviewHttp: asValue(
      createPublicHttp({
        origin: env.ORIGIN,
        timeoutMs: LINK_PREVIEW_TIMEOUT_MS,
      }),
    ),
    chatEvents: asValue(new EventPublisher()),
    activityEvents: asValue(new EventPublisher()),
    chatPresence: asValue(getSharedChatPresence(paths.root)),
    vapidKeys: asValue(vapidKeys),
    pushSenders: asValue({
      webpush: createWebPushSender({
        keys: vapidKeys,
        subject: vapidSubject(env.ORIGIN),
        logger,
      }),
      fcm:
        fcmAccount === null
          ? null
          : createFcmSender({ account: fcmAccount, logger }),
    }),
    appOrigin: asValue(env.ORIGIN),
    oauthHttp: asValue(oauthHttp),
    oauthRuntime: asValue(oauthRuntime),
    secretCipher: asValue(secretCipher),
    secretRuntime: asValue(secretRuntime),
    redactor: asValue(redactor),
    timerScheduler: asValue(
      getSharedTimerScheduler(paths.appDatabaseFile, { logger, redactor }),
    ),
  });

  try {
    container.cradle.secret.publish();
    oauthRuntime.publish();
    container.cradle.webhook.verifySecrets();
  } catch (error) {
    if (error instanceof SecretDecryptionError) {
      throw new Error(
        "Could not decrypt the stored secrets or webhook signing secrets. Check that SECRETS_ENCRYPTION_KEY is the key they were saved with.",
        { cause: error },
      );
    }
    throw error;
  }

  return container;
}
