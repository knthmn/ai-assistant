import { mkdirSync, rmSync } from "node:fs";
import { copyFile, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { createModels, type Provider } from "@earendil-works/pi-ai";
import type { InputSubmissionDraft } from "@earendil-works/pi-durable";
import { EventPublisher } from "@orpc/server";
import type { AwilixContainer } from "awilix";
import { asValue, createContainer, InjectionMode } from "awilix";
import { getTableName, sql } from "drizzle-orm";
import type { SQLiteTable } from "drizzle-orm/sqlite-core";
import { pino } from "pino";
import pinoPretty from "pino-pretty";
import { afterAll, beforeAll, inject } from "vite-plus/test";

import type { AgentLiveStatusDto } from "@/definitions/agentStatus.defn";
import type { AgentHarness } from "@/server/agent/agentHarness";
import { type AgentState, IDLE_AGENT_STATE } from "@/server/agent/agentState";
import { createRedactor } from "@/server/agent/redaction";
import { SESSION_COOKIE } from "@/server/auth/sessionCookie";
import { createSession } from "@/server/auth/tokens";
import { configSchema } from "@/server/config";
import type { Cradle } from "@/server/cradle";
import { type Drizzle, getDatabase } from "@/server/database/database";
import { schema } from "@/server/database/schema";
import { createModelRuntime } from "@/server/models/ModelRuntime";
import { FallbackState, tierModel, withTiers } from "@/server/models/tiers";
import { OAuthRuntime } from "@/server/oauth/OAuthRuntime";
import { ensureDataDirectories, getPaths } from "@/server/paths";
import { createChatPresence } from "@/server/push/chatPresence";
import { loadVapidKeys } from "@/server/push/vapid";
import { SandboxUnavailableError } from "@/server/sandbox/Sandbox";
import { createSecretCipher } from "@/server/secrets/encryption";
import { SecretRuntime } from "@/server/secrets/SecretRuntime";
import { serviceRegistrations } from "@/server/services/registrations";
import { TimerScheduler } from "@/server/timers/TimerScheduler";

const TEST_SECRET_KEY = Buffer.alloc(32, 7);

const stoppedSandbox: Cradle["sandbox"] = {
  ensureRunning: () =>
    Promise.reject(new SandboxUnavailableError("it is not available in tests")),
  hold: () => () => undefined,
  holdForViewer: () => () => undefined,
  awakeUntil: () => undefined,
  keepAwakeUntil: () => undefined,
  close: () => Promise.resolve(),
  running: () => undefined,
  onStop: () => () => undefined,
  onRecovered: () => () => undefined,
  viewerOpen: () => false,
};

export function useTestDependencies(
  options: {
    agent?: (deps: Pick<Cradle, "logger" | "redactor">) => AgentHarness;
    webTransport?: Cradle["webTransport"];
    linkPreviewHttp?: Cradle["linkPreviewHttp"];
    oauthHttp?: Cradle["oauthHttp"];
    sandbox?: Cradle["sandbox"];
    timerScheduler?: Cradle["timerScheduler"];
    pushSenders?: Partial<Cradle["pushSenders"]>;
    claudeCommand?: string;
  } = {},
) {
  let dataDir: string | undefined;
  let database: Drizzle | undefined;
  let agent: AgentHarness | undefined;
  let timerScheduler: Cradle["timerScheduler"] | undefined;
  let container: AwilixContainer<Cradle>;
  const agentSubmissions: InputSubmissionDraft[] = [];

  beforeAll(async () => {
    const logger = pino({ level: "debug" }, pinoPretty());

    dataDir = await mkdtemp(join(tmpdir(), "ai-assistant-test-"));
    const paths = getPaths(dataDir);
    ensureDataDirectories(paths);
    await copyFile(inject("templateDatabaseFile"), paths.appDatabaseFile);

    database = getDatabase({ logger }, paths.appDatabaseFile);
    const secretRuntime = new SecretRuntime();
    const redactor = createRedactor(secretRuntime);
    const secretCipher = createSecretCipher(TEST_SECRET_KEY);
    const oauthHttp: Cradle["oauthHttp"] =
      options.oauthHttp ??
      (() => Promise.reject(new Error("Unexpected OAuth request in a test")));
    const oauthRuntime = new OAuthRuntime({
      database,
      secretCipher,
      secretRuntime,
      oauthHttp,
    });
    agent =
      options.agent?.({ logger, redactor }) ??
      createRecordingAgent(agentSubmissions);
    timerScheduler =
      options.timerScheduler ?? new TimerScheduler({ logger, redactor });
    const config = configSchema.parse({});
    const sandbox = options.sandbox ?? stoppedSandbox;
    container = createContainer<Cradle>({
      injectionMode: InjectionMode.PROXY,
      strict: true,
    });

    container.register({
      ...serviceRegistrations,
      logger: asValue(logger),
      paths: asValue(paths),
      config: asValue(config),
      database: asValue(database),
      agent: asValue(agent),
      modelRuntime: asValue(
        createModelRuntime(paths, {
          claudeCommand: options.claudeCommand ?? "/nonexistent/claude",
          onFallback: () => undefined,
        }),
      ),
      webTransport: asValue(
        options.webTransport ?? {
          search: () =>
            Promise.reject(new Error("Unexpected web search in a test")),
          fetch: () =>
            Promise.reject(new Error("Unexpected web fetch in a test")),
        },
      ),
      linkPreviewHttp: asValue(
        options.linkPreviewHttp ??
          (() =>
            Promise.reject(
              new Error("Unexpected link preview fetch in a test"),
            )),
      ),
      sandbox: asValue(sandbox),
      chatEvents: asValue(new EventPublisher()),
      activityEvents: asValue(new EventPublisher()),
      chatPresence: asValue(createChatPresence()),
      vapidKeys: asValue(loadVapidKeys(paths)),
      pushSenders: asValue({
        webpush: () => Promise.resolve("sent"),
        fcm: () => Promise.resolve("sent"),
        ...options.pushSenders,
      }),
      appOrigin: asValue("https://test.local"),
      oauthRuntime: asValue(oauthRuntime),
      oauthHttp: asValue(oauthHttp),
      secretCipher: asValue(secretCipher),
      secretRuntime: asValue(secretRuntime),
      redactor: asValue(redactor),
      timerScheduler: asValue(timerScheduler),
    });
  });

  afterAll(async () => {
    try {
      await (
        container as AwilixContainer<Cradle> | undefined
      )?.cradle.linkPreview.stop();
      (
        container as AwilixContainer<Cradle> | undefined
      )?.cradle.browserReminder.stop();
      await timerScheduler?.close();
      await agent?.close();
      database?.$client.close();
    } finally {
      if (dataDir !== undefined) {
        await rm(dataDir, { recursive: true, force: true });
      }
    }
  });

  function getContainer() {
    return container;
  }

  function nukeAppState() {
    const database = getContainer().resolve("database");
    const tables = Object.values<SQLiteTable>(schema).map((table) =>
      getTableName(table),
    );

    database.run(sql.raw("PRAGMA foreign_keys = OFF"));
    try {
      database.transaction((tx) => {
        for (const table of tables) {
          tx.run(sql.raw(`DELETE FROM "${table}"`));
        }
      });
    } finally {
      database.run(sql.raw("PRAGMA foreign_keys = ON"));
    }

    getContainer().cradle.secret.publish();
    getContainer().cradle.oauthRuntime.publish();

    const { uploads } = getContainer().resolve("paths");
    rmSync(uploads, { recursive: true, force: true });
    mkdirSync(uploads, { recursive: true, mode: 0o700 });
  }

  function signedInHeaders() {
    const token = createSession(getContainer().resolve("database"));
    return new Headers({ cookie: `${SESSION_COOKIE}=${token}` });
  }

  return { getContainer, nukeAppState, agentSubmissions, signedInHeaders };
}

export function tierModelsOf(provider: Provider, modelId: string) {
  const raw = createModels();
  raw.setProvider(provider);
  const primary = {
    provider: provider.id,
    modelId,
    thinkingLevel: "off",
  } as const;
  return {
    models: withTiers(raw, {
      tiers: () => ({ medium: { primary } }),
      state: new FallbackState(),
      onSwitch: () => undefined,
    }),
    activeModel: () => tierModel("medium"),
  };
}

export function agentStateStub(initial: Partial<AgentState> = {}) {
  let current: AgentState = { ...IDLE_AGENT_STATE, ...initial };
  let placed: string[] = [];
  const listeners = new Set<(state: AgentState) => void>();
  const workListeners = new Set<() => void>();
  let statuses: AgentLiveStatusDto[] = [];
  return {
    state: () => current,
    placedChatMessageIds: () => placed,
    setPlaced: (ids: string[]) => {
      placed = ids;
    },
    watch: (listener: (state: AgentState) => void) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    setState: (change: Partial<AgentState>) => {
      current = { ...current, ...change };
      for (const listener of listeners) listener(current);
    },
    liveStatuses: () => Promise.resolve(statuses),
    setLiveStatuses: (next: AgentLiveStatusDto[]) => {
      statuses = next;
      for (const listener of workListeners) listener();
    },
    watchWork: (listener: () => void) => {
      workListeners.add(listener);
      return () => {
        workListeners.delete(listener);
      };
    },
  };
}

function createRecordingAgent(
  submissions: InputSubmissionDraft[],
): AgentHarness {
  return {
    start: () => Promise.resolve(),
    submit: (draft) => {
      submissions.push(draft);
      return Promise.resolve({ status: "done" });
    },
    enqueue: (draft) => {
      submissions.push(draft);
      return Promise.resolve();
    },
    ...agentStateStub(),
    abortConversation: () => Promise.resolve(),
    abortTask: () => Promise.resolve(),
    close: () => Promise.resolve(),
  };
}
