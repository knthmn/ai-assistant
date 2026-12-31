import { setImmediate } from "node:timers/promises";

import { ConversationBusy } from "@earendil-works/pi-durable";
import { and, asc, eq, gt, isNull, inArray, or, lte } from "drizzle-orm";

import { redactErrorForLog } from "@/server/agent/redaction";
import type { Cradle } from "@/server/cradle";
import { watchEventTable } from "@/server/database/watch.schema";
import {
  notionDelivery,
  pendingNotionEvent,
} from "@/server/watches/notionDelivery";
import { type WatchConnection, watchConnections } from "@/server/watches/store";
import { gapText, wakeText } from "@/server/watches/wakeText";

export const WATCH_WAKE_KIND = "watch.wake";
export const WATCH_RETRY_MS = 30 * 1000;

type EventRow = typeof watchEventTable.$inferSelect;

type Lane = {
  notion: boolean;
  running: Promise<void> | undefined;
  again: boolean;
};
export class WatchDeliveryService {
  #lanes: Lane[] = [
    { notion: false, running: undefined, again: false },
    { notion: true, running: undefined, again: false },
  ];
  #stopped = false;
  #abort = new AbortController();
  #retryAt = Infinity;
  #retryTimer: ReturnType<typeof setTimeout> | undefined;
  constructor(private deps: Cradle) {}

  public async stop(): Promise<void> {
    this.#stopped = true;
    this.#abort.abort();
    clearTimeout(this.#retryTimer);
    await this.whenIdle();
  }

  public async whenIdle(): Promise<void> {
    while (this.#lanes.some((lane) => lane.running !== undefined))
      await Promise.all(
        this.#lanes.flatMap((lane) => (lane.running ? [lane.running] : [])),
      );
  }

  public notify(): void {
    if (this.#stopped) return;
    for (const lane of this.#lanes) this.#notify(lane);
  }

  #notify(lane: Lane) {
    lane.again = true;
    lane.running ??= this.#drain(lane).finally(() => {
      lane.running = undefined;
      if (lane.again && !this.#stopped) this.#notify(lane);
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

  async #drain(lane: Lane): Promise<void> {
    while (lane.again && !this.#stopped) {
      lane.again = false;
      try {
        if (await this.#deliverAll(lane.notion)) continue;
      } catch (error) {
        if (!(error instanceof ConversationBusy))
          this.#logError(error, "Could not deliver watch matches");
      }
      this.#scheduleRetry();
    }
  }

  #scheduleRetry(at = Date.now() + WATCH_RETRY_MS): void {
    if (this.#stopped || this.#retryAt <= at) return;
    clearTimeout(this.#retryTimer);
    this.#retryAt = at;
    this.#retryTimer = setTimeout(
      () => {
        this.#retryAt = Infinity;
        this.#retryTimer = undefined;
        this.notify();
      },
      Math.max(0, at - Date.now()),
    );
    this.#retryTimer.unref();
  }

  async #deliverAll(notion: boolean): Promise<boolean> {
    const { assistant, agent, redactor } = this.deps;
    const eligible = [...watchConnections(this.deps.database).values()]
      .filter(
        (item) =>
          item.problem === null && (item.provider === "notion") === notion,
      )
      .map((item) => item.id);
    if (eligible.length === 0) return true;
    let after = "";
    for (let i = 0; ; i++) {
      if (i > 0 && i % 32 === 0) await setImmediate();
      const event = this.#next(after, eligible);
      if (event === undefined) {
        if (notion) {
          const retry = this.deps.database
            .select({ at: watchEventTable.retryAt })
            .from(watchEventTable)
            .where(
              and(
                isNull(watchEventTable.deliveredAt),
                inArray(watchEventTable.integrationId, eligible),
                gt(watchEventTable.retryAt, new Date(0)),
              ),
            )
            .orderBy(asc(watchEventTable.retryAt))
            .limit(1)
            .get();
          if (retry?.at) this.#scheduleRetry(retry.at.getTime());
        }
        return true;
      }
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
      let content: string | undefined;
      if (event.data?.type === "notion") {
        const outcome = await notionDelivery(
          this.deps,
          event,
          event.data,
          connection,
          this.#abort.signal,
        );
        if (outcome === undefined) continue;
        if (this.#stopped || agent.state().working) return false;
        if (!pendingNotionEvent(this.deps, event)) continue;
        content = outcome;
      } else content = this.#content(event, connection);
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
          or(
            isNull(watchEventTable.retryAt),
            lte(watchEventTable.retryAt, new Date(Date.now())),
          ),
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
    if (event.data?.type !== "mail" || event.watchId === null) return;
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
        .set({ deliveredAt: new Date(), data: null, retryAt: null })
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
