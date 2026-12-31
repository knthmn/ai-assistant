import {
  createHash,
  createHmac,
  randomBytes,
  randomUUID,
  timingSafeEqual,
} from "node:crypto";

import { and, eq } from "drizzle-orm";
import { err, ok, type Result } from "neverthrow";
import { v7 } from "uuid";
import * as z from "zod";

import {
  NOTION_SETUP_MS,
  type NotionSetupDto,
  type NotionSetupChangeInput,
  type NotionTokenCopyInput,
} from "@/definitions/watch.defn";
import type { Cradle } from "@/server/cradle";
import {
  notionSubscriptionTable as subscriptions,
  watchEventTable as events,
} from "@/server/database/watch.schema";
import {
  parseNotionEvent,
  type NotionEvent,
} from "@/server/watches/notionEvent";
import {
  restartNotionWatches,
  subscription,
} from "@/server/watches/notionStore";
import { watchConnections, watchesOf } from "@/server/watches/store";

const Verification = z.strictObject({
  verification_token: z
    .string()
    .min(16)
    .max(1024)
    .regex(/^[\x21-\x7e]+$/u),
});
const stale = { type: "SETUP_CHANGED" } as const;
type SetupError =
  | typeof stale
  | { type: "CONNECTION_NOT_FOUND" }
  | { type: "HTTPS_REQUIRED" };
type Subscription = typeof subscriptions.$inferSelect;

function digest(address: string) {
  return createHash("sha256").update(address).digest("hex");
}
function identity(id: string, field: "token" | "address") {
  return `notion-subscription:${id}:${field}`;
}

function verified(body: Buffer, signature: string | null, token: string) {
  const bytes = /^sha256=([\da-f]{64})$/u.exec(signature ?? "")?.[1];
  return (
    bytes !== undefined &&
    timingSafeEqual(
      Buffer.from(bytes, "hex"),
      createHmac("sha256", token).update(body).digest(),
    )
  );
}

function parse(body: Buffer): unknown {
  try {
    return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(body));
  } catch {
    return undefined;
  }
}

export class NotionPushService {
  constructor(private deps: Cradle) {}

  public setup(id: string): Result<NotionSetupDto, SetupError> {
    const { database, appOrigin, secretCipher } = this.deps;
    if (watchConnections(database, id).get(id)?.provider !== "notion")
      return err({ type: "CONNECTION_NOT_FOUND" });
    const source = subscription(database, id);
    const state = !source
      ? "none"
      : source.enabledAt
        ? "enabled"
        : source.expiresAt.getTime() <= Date.now()
          ? "expired"
          : source.encryptedToken
            ? "received"
            : "waiting";
    const pending = state === "waiting" || state === "received";
    const address =
      pending && source?.encryptedAddress
        ? secretCipher.decrypt(source.encryptedAddress, identity(id, "address"))
        : null;
    return ok({
      state,
      revision: source?.revision ?? "",
      lastNotificationAt: source?.lastNotificationAt ?? null,
      expiresAt: pending ? (source?.expiresAt ?? null) : null,
      endpoint: address
        ? new URL(`/api/webhooks/notion/${address}`, appOrigin).href
        : null,
    });
  }

  public change(
    input: NotionSetupChangeInput,
  ): Result<NotionSetupDto, SetupError> {
    const { database, secretCipher, appOrigin } = this.deps;
    const { connectionId: id, action } = input;
    return database.transaction((): Result<NotionSetupDto, SetupError> => {
      const current = this.setup(id);
      if (current.isErr()) return err(current.error);
      const { revision, state } = current.value;
      if (revision !== input.revision) return err(stale);
      const target = eq(subscriptions.integrationId, id);
      if (action === "start") {
        if (state !== "none" && state !== "expired") return err(stale);
        if (new URL(appOrigin).protocol !== "https:")
          return err({ type: "HTTPS_REQUIRED" });
        const address = randomBytes(32).toString("base64url");
        database.delete(subscriptions).where(target).run();
        database
          .insert(subscriptions)
          .values({
            integrationId: id,
            revision: randomUUID(),
            addressHash: digest(address),
            encryptedAddress: secretCipher.encrypt(
              address,
              identity(id, "address"),
            ),
            expiresAt: new Date(Date.now() + NOTION_SETUP_MS),
          })
          .run();
      } else if (action === "enable") {
        if (state !== "received") return err(stale);
        database
          .update(subscriptions)
          .set({
            revision: randomUUID(),
            enabledAt: new Date(),
            encryptedAddress: null,
          })
          .where(target)
          .run();
        restartNotionWatches(database, id);
      } else {
        if (
          state !== "enabled" ||
          watchesOf(database, id).length !== input.watchCount
        )
          return err(stale);
        database.delete(subscriptions).where(target).run();
        restartNotionWatches(database, id);
      }
      return this.setup(id);
    });
  }

  public copy({
    connectionId: id,
    revision,
  }: NotionTokenCopyInput): Result<{ token: string }, typeof stale> {
    const source = subscription(this.deps.database, id);
    if (
      !source?.encryptedToken ||
      source.revision !== revision ||
      source.enabledAt ||
      source.expiresAt.getTime() <= Date.now()
    )
      return err(stale);
    return ok({
      token: this.deps.secretCipher.decrypt(
        source.encryptedToken,
        identity(id, "token"),
      ),
    });
  }

  public receive(
    address: string,
    body: Buffer,
    signature: string | null,
  ): number {
    const { database, secretCipher } = this.deps;
    const source = database
      .select()
      .from(subscriptions)
      .where(eq(subscriptions.addressHash, digest(address)))
      .get();
    if (!source) return 404;
    const id = source.integrationId;
    const target = and(
      eq(subscriptions.integrationId, id),
      eq(subscriptions.revision, source.revision),
    );
    if (!source.enabledAt) {
      if (source.expiresAt.getTime() <= Date.now() || source.encryptedToken)
        return 401;
      const payload = Verification.safeParse(parse(body));
      if (!payload.success) return 401;
      const encryptedToken = secretCipher.encrypt(
        payload.data.verification_token,
        identity(id, "token"),
      );
      const saved = database
        .update(subscriptions)
        .set({ encryptedToken, revision: randomUUID() })
        .where(target)
        .run();
      return saved.changes ? 200 : 401;
    }
    if (
      !source.encryptedToken ||
      !verified(
        body,
        signature,
        secretCipher.decrypt(source.encryptedToken, identity(id, "token")),
      )
    )
      return 401;
    const payload = parse(body);
    if (payload === undefined) return 400;
    const event = parseNotionEvent(payload);
    const queued = database.transaction(() => {
      const updated = database
        .update(subscriptions)
        .set({ lastNotificationAt: new Date() })
        .where(target)
        .run();
      return (
        updated.changes > 0 && event !== undefined && this.#queue(source, event)
      );
    });
    if (queued) this.deps.watchDelivery.notify();
    return 200;
  }

  #queue(source: Subscription, event: NotionEvent): boolean {
    const { database } = this.deps;
    const { integrationId } = source;
    if (
      !source.enabledAt ||
      event.time < source.enabledAt.getTime() ||
      event.time > Date.now() ||
      watchConnections(database, integrationId).get(integrationId)?.problem !==
        null
    )
      return false;
    let queued = false;
    for (const watch of watchesOf(database, integrationId)) {
      if (
        watch.event !== event.event ||
        !("page" in watch.filters) ||
        watch.filters.page.id !== event.pageId ||
        event.time < Number(watch.startPosition) ||
        (watch.notionProblem && watch.notionProblem !== "missed")
      )
        continue;
      const cooldown =
        source.retryAt && source.retryAt.getTime() > Date.now()
          ? source.retryAt
          : null;
      const added = database
        .insert(events)
        .values({
          id: v7(),
          integrationId,
          watchId: watch.id,
          key: event.id,
          retryAt: cooldown,
          createdAt: new Date(),
          data: {
            type: "notion",
            ...(cooldown ? { failedAt: Date.now() } : {}),
            event,
            name: watch.name,
            instruction: watch.instruction,
          },
        })
        .onConflictDoNothing()
        .run();
      if (added.changes > 0) queued = true;
    }
    return queued;
  }
}
