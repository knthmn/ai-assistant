import { createHash } from "node:crypto";

import { and, eq, inArray } from "drizzle-orm";
import { v7 } from "uuid";

import { WATCH_CHECK_INTERVAL_MS } from "@/definitions/watch.defn";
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
    while (this.#running.size > 0) await Promise.all(this.#running.values());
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

  public notified(id: string): void {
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
    if (watchSource(database, id)?.registeredAt == null) return;
    const signal = AbortSignal.timeout(UNREGISTER_TIMEOUT_MS);
    const ended = this.exclusive(id, async () => {
      const connection = watchConnections(database).get(id);
      if (connection === undefined) return;
      const { provider, request } = this.#client(connection, signal);
      try {
        await provider.unregister(request);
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
        if (!this.#stop.signal.aborted)
          this.#logError(error, id, "Could not check an account for watches");
      }
    }
  }

  async #check(id: string): Promise<void> {
    const { database } = this.deps;
    const connection = watchConnections(database).get(id);
    const source = watchSource(database, id);
    if (
      connection === undefined ||
      connection.problem !== null ||
      source === undefined
    )
      return;
    const client = this.#client(connection, this.#stop.signal);
    const watches = watchesOf(database, id);
    try {
      await this.#syncPush(client, source, watches.length > 0);
    } catch (error) {
      this.#logError(error, id, "Could not end mail notifications");
    }
    if (watches.length === 0) return;
    if (source.position === null) {
      const since = new Date();
      const position = await client.provider.position(client.request);
      this.#move(source, { position, since, checkedAt: since });
      return;
    }
    const startedAt = new Date();
    const from = source.since?.getTime() ?? 0;
    const active = watches
      .filter((watch) => !watch.folderMissing)
      .map((watch) => ({
        id: watch.id,
        filters: watch.filters,
        startPosition: watch.startPosition,
        account: connection.account,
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
    let current = source;
    try {
      for await (const step of client.provider.changes(
        client.request,
        source.position,
        active,
      )) {
        if (!this.#store(current, step, byId)) return;
        current = { ...current, position: step.position };
      }
      this.#move(current, { checkedAt: startedAt });
    } catch (error) {
      if (!(error instanceof PositionExpiredError)) throw error;
      await this.#restart(client, current);
    }
  }

  async #restart(client: Client, source: WatchSourceRow): Promise<void> {
    const { database, watchDelivery } = this.deps;
    const now = new Date();
    const position = await client.provider.position(client.request);
    const from = source.checkedAt ?? source.since ?? now;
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
      database
        .insert(watchEventTable)
        .values({
          id: v7(),
          integrationId: source.integrationId,
          watchId: null,
          key: `gap:${String(from.getTime())}`,
          data: { type: "gap", from: from.getTime(), to: now.getTime() },
          createdAt: now,
        })
        .run();
    });
    watchDelivery.notify();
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
        if (
          source.pauses.some(
            ({ from, to }) =>
              mail.receivedAt >= from && (to === null || mail.receivedAt < to),
          )
        )
          continue;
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
      for (const watchId of step.missingFolder)
        database
          .update(watchTable)
          .set({ folderMissing: true })
          .where(eq(watchTable.id, watchId))
          .run();
      return true;
    });
    if (stored && step.appearances.some((item) => item.mail !== null))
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
    { provider, request }: Client,
    source: WatchSourceRow,
    watched: boolean,
  ): Promise<void> {
    const { database } = this.deps;
    const { integrationId, topic, registeredAt } = source;
    if (topic === null || !watched) {
      if (registeredAt === null) return;
      await provider.unregister(request);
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
      await provider.register(request, topic);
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

  #logError(error: unknown, connectionId: string, message: string): void {
    this.deps.logger[error instanceof ClientError ? "warn" : "error"](
      { err: redactErrorForLog(this.deps.redactor, error), connectionId },
      message,
    );
  }
}
