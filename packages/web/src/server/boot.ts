import process from "node:process";

import { definePlugin } from "nitro";

import { getServerEnv } from "@/env";
import { createAppContainer } from "@/server/container";
import type { Cradle } from "@/server/cradle";

export async function shutDown(
  cradle: Pick<Cradle, "agent" | "logger"> & {
    sandbox: Pick<Cradle["sandbox"], "close">;
    timerScheduler: Pick<Cradle["timerScheduler"], "close">;
    webhookDelivery: Pick<Cradle["webhookDelivery"], "stop">;
    watchCheck: Pick<Cradle["watchCheck"], "stop">;
    watchDelivery: Pick<Cradle["watchDelivery"], "stop">;
    linkPreview: Pick<Cradle["linkPreview"], "stop">;
    browserReminder: Pick<Cradle["browserReminder"], "stop">;
    agentLiveStatus: Pick<Cradle["agentLiveStatus"], "stop">;
  },
) {
  cradle.browserReminder.stop();
  cradle.agentLiveStatus.stop();
  try {
    await cradle.timerScheduler.close();
  } catch (error) {
    cradle.logger.error({ err: error }, "Could not stop the timers");
  }
  try {
    await cradle.webhookDelivery.stop();
  } catch (error) {
    cradle.logger.error({ err: error }, "Could not stop the webhook delivery");
  }
  try {
    await cradle.watchCheck.stop();
    await cradle.watchDelivery.stop();
  } catch (error) {
    cradle.logger.error({ err: error }, "Could not stop the watches");
  }
  try {
    await cradle.linkPreview.stop();
  } catch (error) {
    cradle.logger.error({ err: error }, "Could not stop the link previews");
  }
  try {
    await cradle.agent.close();
  } catch (error) {
    cradle.logger.error({ err: error }, "Could not close the agent");
  }
  try {
    await cradle.sandbox.close();
  } catch (error) {
    cradle.logger.error({ err: error }, "Could not close the sandbox");
  }
  cradle.logger.info("Shut down the agent and its sandbox");
}

const SIGNAL_EXIT_CODES = { SIGINT: 130, SIGTERM: 143 } as const;
const HTTP_CLOSE_GRACE_MS = 5_000;
const SHUTDOWN_LIMIT_MS = 60_000;

export function handleShutdownSignals(
  shutDown: () => Promise<void>,
  exit: (code: number) => void,
) {
  let shuttingDown = false;
  return (signal: keyof typeof SIGNAL_EXIT_CODES) => {
    const exitForSignal = () => {
      exit(SIGNAL_EXIT_CODES[signal]);
    };
    if (shuttingDown) {
      exitForSignal();
      return;
    }
    shuttingDown = true;
    setTimeout(exitForSignal, SHUTDOWN_LIMIT_MS).unref();
    void shutDown().then(() => {
      setTimeout(exitForSignal, HTTP_CLOSE_GRACE_MS).unref();
    });
  };
}

export default definePlugin(() => {
  const container = createAppContainer(getServerEnv());
  void container.cradle.assistant.start();
  const onSignal = handleShutdownSignals(
    () => shutDown(container.cradle),
    (code) => process.exit(code),
  );
  for (const signal of ["SIGINT", "SIGTERM"] as const) {
    process.on(signal, () => {
      onSignal(signal);
    });
  }
});
