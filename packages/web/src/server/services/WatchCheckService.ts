import { createHash } from "node:crypto";

import { and, eq, inArray, isNull, sql } from "drizzle-orm";
import { v7 } from "uuid";

import {
  type MailFilters,
  WATCH_CHECK_INTERVAL_MS,
} from "@/definitions/watch.defn";
import { redactErrorForLog } from "@/server/agent/redaction";
import {
  ClientError,
  type ProviderRequest,
} from "@/server/connections/clients/contracts";
import { providerRequest } from "@/server/connections/providerRequest";
import type { Cradle } from "@/server/cradle";
import {
  watchAppearanceTable as appearance,
  watchEventTable,
  watchSourceTable,
  watchTable,
} from "@/server/database/watch.schema";
import { gmailPush } from "@/server/watches/gmail";
import { syncOutlookSubscriptions } from "@/server/watches/outlookSubscriptions";
import {
  PositionExpiredError,
  type WatchProvider,
  type WatchStep,
} from "@/server/watches/provider";
import { watchProviders } from "@/server/watches/providers";
import {
  atPosition,
  isRejected,
  updateSource,
  type WatchConnection,
  watchConnections,
  watchesOf,
  watchSource,
  type WatchSourceRow,
  type WatchRow,
} from "@/server/watches/store";

export const WATCH_PUSH_GAP_MS = 5 * 1000;
export const WATCH_RENEW_MS = 24 * 60 * 60 * 1000;
const UNREGISTER_TIMEOUT_MS = 5 * 1000;

type Client = { provider: WatchProvider; request: ProviderRequest };

function readAt(source: WatchSourceRow, time: number) {
  return !source.pauses.some(
    ({ from, to }) => time >= from && (to === null || time < to),
  );
}

function fingerprint(key: string) {
  return createHash("sha256").update(key).digest("base64url");
}

export class WatchCheckService {
  #timer: ReturnType<typeof setInterval> | undefined;
  #pushes = new Map<
    string,
    { at: number; timer: ReturnType<typeof setTimeout> | undefined }
  >();
  #running = new Map<string, Promise<void>>();
  #again = new Set<string>();
  #updating = new Map<string, Promise<void>>();
  #pending = new Set<string>();
  #retry = new Map<string, { revision: number; at: number }>();
  #stop = new AbortController();
  constructor(private deps: Cradle) {}

  public start(): void {
    if (this.#stop.signal.aborted || this.#timer !== undefined) return;
    this.#timer = setInterval(() => {
      this.#requestAll();
    }, WATCH_CHECK_INTERVAL_MS);
    this.#timer.unref();
    this.#requestAll();
  }

  public async stop(): Promise<void> {
    this.#stop.abort();
    clearInterval(this.#timer);
    for (const { timer } of this.#pushes.values()) clearTimeout(timer);
    await this.whenIdle();
  }

  public async whenIdle(): Promise<void> {
    while (this.#running.size > 0 || this.#updating.size > 0)
      await Promise.all([
        ...this.#running.values(),
        ...this.#updating.values(),
      ]);
  }

  public request(id: string): void {
    if (this.#stop.signal.aborted) return;
    this.#again.add(id);
    if (this.#running.has(id)) return;
    this.#running.set(
      id,
      this.#run(id).finally(() => {
        this.#running.delete(id);
      }),
    );
  }

  public notified(id: string, lifecycle = false): void {
    if (lifecycle) this.#retry.delete(id);
    if (this.#stop.signal.aborted) return;
    const push = this.#pushes.get(id) ?? { at: 0, timer: undefined };
    this.#pushes.set(id, push);
    if (push.timer !== undefined) return;
    push.timer = setTimeout(
      () => {
        push.timer = undefined;
        push.at = Date.now();
        this.request(id);
      },
      Math.max(0, push.at + WATCH_PUSH_GAP_MS - Date.now()),
    );
    push.timer.unref();
  }

  public exclusive<T>(id: string, work: () => Promise<T>): Promise<T> {
    return this.deps.oauthRuntime.run(`watch:${id}`, work);
  }

  public async unregister(id: string): Promise<void> {
    const { database } = this.deps;
    const source = watchSource(database, id);
    if (!source) return;
    const signal = AbortSignal.timeout(UNREGISTER_TIMEOUT_MS);
    const ended = this.exclusive(id, async () => {
      const connection = watchConnections(database).get(id);
      if (connection === undefined) return;
      const { request } = this.#client(connection, signal);
      try {
        if (connection.provider === "outlook") {
          this.#retry.delete(id);
          this.#pending.delete(id);
          await this.#updating.get(id);
          await syncOutlookSubscriptions(this.deps, request, id, [], signal);
        } else if (source.registeredAt) await gmailPush.unregister(request);
      } catch (error) {
        this.#logError(error, id, "Could not end mail notifications");
      }
      updateSource(database, id, { registeredAt: null });
    });
    await Promise.race([
      ended,
      new Promise((resolve) => {
        signal.addEventListener("abort", resolve, { once: true });
      }),
    ]);
  }

  #requestAll(): void {
    try {
      for (const { id } of this.deps.database
        .select({ id: watchSourceTable.integrationId })
        .from(watchSourceTable)
        .all())
        this.request(id);
    } catch (error) {
      this.deps.logger.error(
        { err: redactErrorForLog(this.deps.redactor, error) },
        "Could not start the watch checks",
      );
    }
  }

  async #run(id: string): Promise<void> {
    while (this.#again.delete(id) && !this.#stop.signal.aborted) {
      try {
        await this.exclusive(id, () => this.#check(id));
      } catch (error) {
        if (!this.#stop.signal.aborted) this.#logCheckError(error, id, "mail");
      }
    }
  }

  #updateSubscriptions(id: string) {
    this.#pending.add(id);
    if (this.#updating.has(id)) return;
    this.#updating.set(
      id,
      this.#maintain(id)
        .catch((error: unknown) => {
          if (!this.#stop.signal.aborted)
            this.#logError(error, id, "Could not update mail notifications");
        })
        .finally(() => {
          this.#updating.delete(id);
          if (this.#pending.delete(id) && !this.#stop.signal.aborted)
            this.#updateSubscriptions(id);
        }),
    );
  }

  async #maintain(id: string) {
    this.#pending.delete(id);
    const { database } = this.deps;
    const connection = watchConnections(database).get(id);
    const source = watchSource(database, id);
    if (!connection || connection.problem || !source) return;
    const retry = this.#retry.get(id);
    if (retry?.revision === source.revision && retry.at > Date.now()) return;
    this.#retry.set(id, {
      revision: source.revision,
      at: Date.now() + WATCH_CHECK_INTERVAL_MS,
    });
    const signal = this.#stop.signal;
    const { request } = this.#client(connection, signal);
    const failed = await syncOutlookSubscriptions(
      this.deps,
      request,
      id,
      watchesOf(database, id),
      signal,
    );
    if (!failed) this.#retry.delete(id);
  }

  async #check(id: string): Promise<void> {
    const { database } = this.deps;
    const connection = watchConnections(database).get(id);
    const source = watchSource(database, id);
    if (
      connection === undefined ||
      connection.provider === "notion" ||
      connection.problem !== null ||
      source === undefined
    )
      return;
    const client = this.#client(connection, this.#stop.signal);
    const watches = watchesOf(database, id);
    try {
      if (connection.provider === "outlook") this.#updateSubscriptions(id);
      else await this.#syncPush(client, source, watches.length > 0);
    } catch (error) {
      this.#logError(error, id, "Could not end mail notifications");
    }
    if (watches.length === 0) return;
    try {
      await this.#poll(client, source, watches, connection.account);
    } catch (error) {
      if (!this.#stop.signal.aborted)
        this.#recordCheck(
          source,
          watches,
          new Set(watches.map((watch) => watch.id)),
        );
      throw error;
    }
  }

  async #poll(
    client: Client,
    source: WatchSourceRow,
    watches: WatchRow[],
    account: string,
  ) {
    const { database } = this.deps;
    if (source.position === null) {
      const since = new Date();
      const position = await client.provider.position(client.request);
      if (this.#move(source, { position, since, checkedAt: since }))
        this.#recordCheck(source, watches, new Set());
      return;
    }
    const startedAt = new Date();
    const from = source.since?.getTime() ?? 0;
    const active = watches
      .filter((watch) => !watch.folderMissing)
      .filter(
        (
          watch,
        ): watch is WatchRow & {
          filters: MailFilters;
        } => "folders" in watch.filters,
      )
      .map((watch) => ({
        id: watch.id,
        filters: {
          ...watch.filters,
          folders: watch.filters.folders.filter((folder) => !folder.missing),
        },
        startPosition: watch.startPosition,
        account,
        readAt: (time: number) => readAt(source, time),
        pending: (key: string) =>
          database
            .select({ pending: appearance.pending })
            .from(appearance)
            .where(
              and(
                eq(appearance.watchId, watch.id),
                eq(appearance.fingerprint, fingerprint(key)),
              ),
            )
            .get()?.pending === true,
        since: new Date(Math.max(watch.createdAt.getTime(), from)),
      }));
    const byId = new Map(watches.map((watch) => [watch.id, watch]));
    const failed = new Set<string>();
    let current = source;
    try {
      for await (const step of client.provider.changes(
        client.request,
        source.position,
        active,
      )) {
        if ("failed" in step) {
          if (this.#stop.signal.aborted) return;
          for (const id of step.failed) failed.add(id);
          this.#logCheckError(step.error, source.integrationId, step.operation);
          continue;
        }
        if (!this.#store(current, step, byId)) return;
        current = { ...current, position: step.position };
      }
      if (!failed.size) this.#move(current, { checkedAt: startedAt });
    } catch (error) {
      if (!(error instanceof PositionExpiredError)) throw error;
      await this.#restart(client, current);
    }
    this.#recordCheck(source, watches, failed);
  }

  #recordCheck(
    source: WatchSourceRow,
    watches: WatchRow[],
    failed: Set<string>,
  ) {
    const { database } = this.deps;
    if (
      watchSource(database, source.integrationId)?.revision !== source.revision
    )
      return;
    const increment: string[] = [];
    const clear: string[] = [];
    for (const watch of watches) {
      if (watch.folderMissing) continue;
      if (failed.has(watch.id)) {
        if (watch.checkFailures < 2) increment.push(watch.id);
      } else if (watch.checkFailures) clear.push(watch.id);
    }
    if (increment.length)
      database
        .update(watchTable)
        .set({ checkFailures: sql`${watchTable.checkFailures}+1` })
        .where(inArray(watchTable.id, increment))
        .run();
    if (clear.length)
      database
        .update(watchTable)
        .set({ checkFailures: 0 })
        .where(inArray(watchTable.id, clear))
        .run();
  }

  async #restart(client: Client, source: WatchSourceRow): Promise<void> {
    const { database, watchDelivery } = this.deps;
    const now = new Date();
    const position = await client.provider.position(client.request);
    database.transaction(() => {
      if (
        !this.#move(source, {
          position,
          since: now,
          checkedAt: now,
          pauses: [],
        })
      )
        return;
      this.#clearPending(
        watchesOf(database, source.integrationId).map((watch) => watch.id),
      );
      this.#missed(source, now);
    });
    watchDelivery.notify();
  }

  #missed(source: WatchSourceRow, now: Date) {
    const { database } = this.deps;
    const from = source.checkedAt ?? source.since ?? now;
    const key = `gap:${String(from.getTime())}`;
    if (
      database
        .select({ id: watchEventTable.id })
        .from(watchEventTable)
        .where(
          and(
            isNull(watchEventTable.watchId),
            eq(watchEventTable.integrationId, source.integrationId),
            eq(watchEventTable.key, key),
          ),
        )
        .get()
    )
      return;
    database
      .insert(watchEventTable)
      .values({
        id: v7(),
        integrationId: source.integrationId,
        watchId: null,
        key,
        data: { type: "gap", from: from.getTime(), to: now.getTime() },
        createdAt: now,
      })
      .run();
  }

  #clearPending(ids: string[]): void {
    this.deps.database
      .delete(appearance)
      .where(
        and(inArray(appearance.watchId, ids), eq(appearance.pending, true)),
      )
      .run();
  }

  #store(
    source: WatchSourceRow,
    step: WatchStep,
    watches: ReadonlyMap<string, WatchRow>,
  ): boolean {
    const { database, watchDelivery } = this.deps;
    const now = new Date();
    const stored = database.transaction(() => {
      if (!this.#move(source, { position: step.position })) return false;
      if (step.missedUntil) this.#missed(source, step.missedUntil);
      if (step.final) this.#clearPending([...watches.keys()]);
      for (const { watchId, key, pending, mail } of step.appearances) {
        const marker = { watchId, fingerprint: fingerprint(key) };
        if (mail === null || pending) {
          database
            .insert(appearance)
            .values({ ...marker, pending })
            .onConflictDoUpdate({
              target: [appearance.watchId, appearance.fingerprint],
              set: { pending },
              setWhere: eq(appearance.pending, true),
            })
            .run();
          continue;
        }
        const prior = database
          .select({ pending: appearance.pending })
          .from(appearance)
          .where(
            and(
              eq(appearance.watchId, watchId),
              eq(appearance.fingerprint, marker.fingerprint),
            ),
          )
          .get();
        if (prior && !prior.pending) continue;
        if (!readAt(source, mail.receivedAt)) continue;
        const watch = watches.get(watchId);
        if (!watch) throw new Error("Unknown watch");
        const added = database
          .insert(watchEventTable)
          .values({
            id: v7(),
            integrationId: source.integrationId,
            watchId,
            key,
            data: {
              type: "mail",
              mail,
              name: watch.name,
              instruction: watch.instruction,
            },
            createdAt: now,
          })
          .onConflictDoNothing()
          .run();
        if (added.changes > 0)
          database
            .update(watchTable)
            .set({ lastMatchAt: now })
            .where(eq(watchTable.id, watchId))
            .run();
      }
      if (step.missingFolders.length) {
        const missing = new Set(step.missingFolders);
        for (const { id, filters } of watchesOf(
          database,
          source.integrationId,
        )) {
          if (
            !("folders" in filters) ||
            !filters.folders.some((folder) => missing.has(folder.id))
          )
            continue;
          const folders = filters.folders.map((folder) =>
            missing.has(folder.id) ? { ...folder, missing: true } : folder,
          );
          database
            .update(watchTable)
            .set({
              filters: { ...filters, folders },
              folderMissing: folders.every((folder) => folder.missing),
            })
            .where(eq(watchTable.id, id))
            .run();
        }
      }
      return true;
    });
    if (
      stored &&
      (step.missedUntil || step.appearances.some((item) => item.mail !== null))
    )
      watchDelivery.notify();
    return stored;
  }

  #move(source: WatchSourceRow, values: Partial<WatchSourceRow>): boolean {
    const { database } = this.deps;
    if (watchConnections(database).get(source.integrationId)?.problem !== null)
      return false;
    return (
      database
        .update(watchSourceTable)
        .set(values)
        .where(atPosition(source))
        .run().changes > 0
    );
  }

  async #syncPush(
    { request }: Client,
    source: WatchSourceRow,
    watched: boolean,
  ): Promise<void> {
    const { database } = this.deps;
    const { integrationId, topic, registeredAt } = source;
    if (topic === null || !watched) {
      if (registeredAt === null) return;
      await gmailPush.unregister(request);
      updateSource(database, integrationId, { registeredAt: null });
      return;
    }
    if (
      registeredAt !== null &&
      source.pushProblem !== "topic" &&
      Date.now() - registeredAt.getTime() < WATCH_RENEW_MS
    )
      return;
    try {
      await gmailPush.register(request, topic);
      updateSource(database, integrationId, {
        registeredAt: new Date(),
        ...(source.pushProblem === "topic" ? { pushProblem: null } : {}),
      });
    } catch (error) {
      if (isRejected(error))
        updateSource(database, integrationId, { pushProblem: "topic" });
      this.#logError(
        error,
        integrationId,
        "Could not renew mail notifications",
      );
    }
  }

  #client(connection: WatchConnection, signal: AbortSignal): Client {
    const provider = watchProviders[connection.provider];
    if (!provider)
      throw new ClientError("Watches are not available on this connection.");
    return {
      provider,
      request: providerRequest(
        this.deps,
        connection.ref,
        provider.service,
        ["read"],
        signal,
      ),
    };
  }

  #logCheckError(error: unknown, connectionId: string, operation: string) {
    this.deps.logger[error instanceof ClientError ? "warn" : "error"](
      {
        connectionId,
        operation,
        ...(error instanceof ClientError
          ? { status: error.status, providerCode: error.providerCode }
          : {}),
        errorType: error instanceof Error ? error.name : "Unknown",
      },
      "Could not check mail for watches",
    );
  }
  #logError(error: unknown, connectionId: string, message: string): void {
    this.deps.logger[error instanceof ClientError ? "warn" : "error"](
      { err: redactErrorForLog(this.deps.redactor, error), connectionId },
      message,
    );
  }
}
