import { setImmediate } from "node:timers/promises";

import { BACKGROUND_INPUT_WHEN_BUSY } from "@/server/agent/inputOrder";
import { redactErrorForLog } from "@/server/agent/redaction";
import {
  formatWebhookInput,
  WEBHOOK_INPUT_KIND,
} from "@/server/agent/webhookExtension";
import type { Cradle } from "@/server/cradle";
import type { StoredWebhookRequest } from "@/server/services/WebhookService";
import {
  type HandlerResponse,
  runWebhookHandler,
} from "@/server/webhooks/handlerRunner";

const WEBHOOK_PRUNE_INTERVAL_MS = 24 * 60 * 60 * 1000;
export const WEBHOOK_RETRY_MS = 30 * 1000;
const PRUNE_BATCH_SIZE = 1000;

export class WebhookDeliveryService {
  #running: Promise<void> | undefined;
  #again = false;
  #stopped = false;
  #pruneTimer: ReturnType<typeof setInterval> | undefined;
  #retryTimer: ReturnType<typeof setTimeout> | undefined;
  #handling = new Map<string, Promise<HandlerResponse | null>>();
  constructor(private deps: Cradle) {}

  public async respond(requestId: string): Promise<HandlerResponse | null> {
    const request = this.deps.webhook.request(requestId);
    if (request?.state !== "pending") return null;
    return this.#handleOnce(request);
  }

  public start(): void {
    if (this.#stopped) return;
    if (this.#pruneTimer === undefined) {
      void this.#prune();
      this.#pruneTimer = setInterval(() => {
        void this.#prune();
      }, WEBHOOK_PRUNE_INTERVAL_MS);
      this.#pruneTimer.unref();
    }
    this.notify();
  }

  public async stop(): Promise<void> {
    this.#stopped = true;
    clearInterval(this.#pruneTimer);
    this.#pruneTimer = undefined;
    clearTimeout(this.#retryTimer);
    this.#retryTimer = undefined;
    await this.whenIdle();
  }

  public notify(): void {
    if (this.#stopped) return;
    this.#again = true;
    this.#running ??= this.#drain().finally(() => {
      this.#running = undefined;
    });
  }

  public whenIdle(): Promise<void> {
    return this.#running ?? Promise.resolve();
  }

  async #drain(): Promise<void> {
    while (this.#again && !this.#stopped) {
      this.#again = false;
      let finished = false;
      try {
        finished = await this.#deliverAll();
      } catch (error) {
        this.deps.logger.error(
          { err: redactErrorForLog(this.deps.redactor, error) },
          "Could not deliver webhook requests",
        );
      }
      if (!finished) this.#scheduleRetry();
    }
  }

  #scheduleRetry() {
    if (this.#stopped || this.#retryTimer !== undefined) return;
    this.#retryTimer = setTimeout(() => {
      this.#retryTimer = undefined;
      this.notify();
    }, WEBHOOK_RETRY_MS);
    this.#retryTimer.unref();
  }

  async #deliverAll(): Promise<boolean> {
    const { webhook } = this.deps;
    while (!this.#stopped) {
      const request = webhook.nextUnfinished();
      if (request === undefined) return true;
      if (request.state === "pending") {
        await this.#handleOnce(request);
        continue;
      }
      if (!(await this.#submit(request))) return false;
    }
    return true;
  }

  #handleOnce(request: StoredWebhookRequest): Promise<HandlerResponse | null> {
    const running = this.#handling.get(request.id);
    if (running !== undefined) return running;
    const handling = this.#handle(request).finally(() => {
      this.#handling.delete(request.id);
    });
    this.#handling.set(request.id, handling);
    return handling;
  }

  async #handle(
    request: StoredWebhookRequest,
  ): Promise<HandlerResponse | null> {
    const { webhook } = this.deps;
    const target = webhook.target(request.webhookId);
    if (target === undefined) return null;
    if (target.handler === "") {
      webhook.markQueued(request.id, { note: null, handlerError: null });
      return null;
    }
    const result = await runWebhookHandler(target.handler, request, {
      name: target.name,
      secret: target.secret,
    });
    switch (result.type) {
      case "drop":
        webhook.markDropped(request.id, result.note);
        return result.response;
      case "wake":
        webhook.markQueued(request.id, {
          note: result.note,
          handlerError: null,
        });
        return result.response;
      case "error":
        webhook.markQueued(request.id, {
          note: null,
          handlerError: result.message,
        });
        return null;
    }
  }

  async #submit(request: StoredWebhookRequest): Promise<boolean> {
    const { webhook, assistant, agent, redactor, logger } = this.deps;
    const target = webhook.target(request.webhookId);
    if (target === undefined) return true;
    await assistant.start();
    if (!assistant.isStarted() || this.#stopped) return false;
    try {
      await agent.enqueue({
        type: "input",
        content: redactor.redact(formatWebhookInput(target, request)),
        requestId: `webhook:${request.id}`,
        whenBusy: BACKGROUND_INPUT_WHEN_BUSY,
        entry: {
          kind: WEBHOOK_INPUT_KIND,
          data: { webhookId: target.id, requestId: request.id },
        },
      });
    } catch (error) {
      // bearer:disable javascript_lang_logger_leak
      logger.error(
        { err: redactErrorForLog(redactor, error), requestId: request.id },
        "Could not submit a webhook request to the agent",
      );
      return false;
    }
    webhook.markDelivered(request.id);
    return true;
  }

  async #prune() {
    try {
      const now = new Date();
      while (
        !this.#stopped &&
        this.deps.webhook.prune(now, PRUNE_BATCH_SIZE) === PRUNE_BATCH_SIZE
      ) {
        await setImmediate();
      }
    } catch (error) {
      this.deps.logger.error(
        { err: error },
        "Could not delete old webhook requests",
      );
    }
  }
}
