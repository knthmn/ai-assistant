import { ConversationBusy } from "@earendil-works/pi-durable";
import { and, asc, eq, gt, isNull, inArray } from "drizzle-orm";

import { redactErrorForLog } from "@/server/agent/redaction";
import type { Cradle } from "@/server/cradle";
import { watchEventTable } from "@/server/database/watch.schema";
import { type WatchConnection, watchConnections } from "@/server/watches/store";
import { gapText, wakeText } from "@/server/watches/wakeText";

export const WATCH_WAKE_KIND = "watch.wake";
export const WATCH_RETRY_MS = 30 * 1000;

type EventRow = typeof watchEventTable.$inferSelect;

export class WatchDeliveryService {
  #running: Promise<void> | undefined;
  #again = false;
  #stopped = false;
  #retryTimer: ReturnType<typeof setTimeout> | undefined;
  constructor(private deps: Cradle) {}

  public async stop(): Promise<void> {
    this.#stopped = true;
    clearTimeout(this.#retryTimer);
    await this.whenIdle();
  }

  public whenIdle(): Promise<void> {
    return this.#running ?? Promise.resolve();
  }

  public notify(): void {
    if (this.#stopped) return;
    this.#again = true;
    this.#running ??= this.#drain().finally(() => {
      this.#running = undefined;
    });
  }

  public async withdraw(
    deleted: { watchId: string } | { connectionId: string },
  ): Promise<void> {
    try {
      await this.deps.agent.withdraw(({ kind, data }) => {
        if (
          kind !== WATCH_WAKE_KIND ||
          typeof data !== "object" ||
          data === null ||
          Array.isArray(data)
        )
          return false;
        return "watchId" in deleted
          ? data["watchId"] === deleted.watchId
          : data["connectionId"] === deleted.connectionId;
      });
    } catch (error) {
      this.#logError(error, "Could not withdraw the wakes of a deleted watch");
    }
  }

  async #drain(): Promise<void> {
    while (this.#again && !this.#stopped) {
      this.#again = false;
      try {
        if (await this.#deliverAll()) continue;
      } catch (error) {
        if (!(error instanceof ConversationBusy))
          this.#logError(error, "Could not deliver watch matches");
      }
      this.#scheduleRetry();
    }
  }

  #scheduleRetry(): void {
    if (this.#stopped || this.#retryTimer !== undefined) return;
    this.#retryTimer = setTimeout(() => {
      this.#retryTimer = undefined;
      this.notify();
    }, WATCH_RETRY_MS);
    this.#retryTimer.unref();
  }

  async #deliverAll(): Promise<boolean> {
    const { assistant, agent, redactor } = this.deps;
    const eligible = [...watchConnections(this.deps.database).values()]
      .filter((item) => item.problem === null)
      .map((item) => item.id);
    if (eligible.length === 0) return true;
    let after = "";
    for (;;) {
      const event = this.#next(after, eligible);
      if (event === undefined) return true;
      after = event.id;
      await assistant.start();
      if (!assistant.isStarted() || this.#stopped) return false;
      if (agent.state().working) return false;
      const connection = watchConnections(
        this.deps.database,
        event.integrationId,
      ).get(event.integrationId);
      if (!connection || connection.problem !== null) {
        eligible.splice(eligible.indexOf(event.integrationId), 1);
        if (!eligible.length) return true;
        continue;
      }
      const content = this.#content(event, connection);
      if (content === undefined) continue;
      await agent.enqueue({
        type: "input",
        content: redactor.redact(content),
        requestId: `watch:${event.id}`,
        whenBusy: "reject",
        entry: {
          kind: WATCH_WAKE_KIND,
          data: {
            watchId: event.watchId,
            connectionId: event.integrationId,
            eventId: event.id,
          },
        },
      });
      if (!this.#markDelivered(event.id))
        await this.withdraw(
          event.watchId === null
            ? { connectionId: event.integrationId }
            : { watchId: event.watchId },
        );
    }
  }

  #next(after: string, eligible: string[]): EventRow | undefined {
    return this.deps.database
      .select()
      .from(watchEventTable)
      .where(
        and(
          isNull(watchEventTable.deliveredAt),
          inArray(watchEventTable.integrationId, eligible),
          gt(watchEventTable.id, after),
        ),
      )
      .orderBy(asc(watchEventTable.id))
      .limit(1)
      .get();
  }

  #content(event: EventRow, connection: WatchConnection): string | undefined {
    const { database } = this.deps;
    if (
      !database
        .select({ id: watchEventTable.id })
        .from(watchEventTable)
        .where(eq(watchEventTable.id, event.id))
        .get()
    )
      return;
    if (event.data?.type === "gap")
      return gapText(event.id, connection, event.data);
    if (event.data === null || event.watchId === null) return;
    return wakeText(
      event.id,
      {
        id: event.watchId,
        name: event.data.name,
        instruction: event.data.instruction,
      },
      connection,
      event.data.mail,
    );
  }

  #markDelivered(id: string): boolean {
    return (
      this.deps.database
        .update(watchEventTable)
        .set({ deliveredAt: new Date(), data: null })
        .where(eq(watchEventTable.id, id))
        .run().changes > 0
    );
  }

  #logError(error: unknown, message: string): void {
    this.deps.logger.error(
      { err: redactErrorForLog(this.deps.redactor, error) },
      message,
    );
  }
}
