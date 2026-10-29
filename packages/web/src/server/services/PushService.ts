import { msg } from "@lingui/core/macro";
import { and, eq } from "drizzle-orm";
import { err, ok, type Result } from "neverthrow";
import { v7 } from "uuid";

import type { MessageDto } from "@/definitions/message.defn";
import {
  PUSH_BODY_MAX_LENGTH,
  type PushCapabilitiesDto,
  type PushDeviceDto,
  type PushFcmSubscribeInput,
  type PushDeviceUpdateInput,
  type PushPayload,
  type PushSubscribeInput,
} from "@/definitions/push.defn";
import { createI18n, DEFAULT_LOCALE, isLocaleValid } from "@/lib/lingui";
import type { Cradle } from "@/server/cradle";
import { pushDeviceTable } from "@/server/database/push.schema";
import { deviceKind } from "@/server/push/deviceKind";
import type { PushSendOptions } from "@/server/push/PushSender";

export type PushError =
  | { type: "PUSH_DEVICE_NOT_FOUND" }
  | { type: "PUSH_FAILED" }
  | { type: "PUSH_UNAVAILABLE" };

type PushRow = typeof pushDeviceTable.$inferSelect;

export class PushService {
  constructor(private deps: Cradle) {}

  public vapidPublicKey(): string {
    return this.deps.vapidKeys.publicKey;
  }

  public capabilities(): PushCapabilitiesDto {
    return { fcm: this.deps.pushSenders.fcm !== null };
  }

  public subscribe(
    sessionId: string,
    input: PushSubscribeInput,
    userAgent: string | null,
  ): PushDeviceDto {
    return this.#upsert(sessionId, userAgent, {
      transport: "webpush",
      endpoint: input.endpoint,
      keys: input.keys,
      locale: input.locale,
    });
  }

  public subscribeFcm(
    sessionId: string,
    input: PushFcmSubscribeInput,
    userAgent: string | null,
  ): Result<PushDeviceDto, Extract<PushError, { type: "PUSH_UNAVAILABLE" }>> {
    if (this.deps.pushSenders.fcm === null) {
      return err({ type: "PUSH_UNAVAILABLE" });
    }
    return ok(
      this.#upsert(sessionId, userAgent, {
        transport: "fcm",
        endpoint: input.token,
        keys: null,
        locale: input.locale,
      }),
    );
  }

  #upsert(
    sessionId: string,
    userAgent: string | null,
    device: Pick<PushRow, "transport" | "endpoint" | "keys" | "locale">,
  ): PushDeviceDto {
    const id = v7();
    const kind = deviceKind(userAgent);
    this.deps.database.transaction((tx) => {
      tx.delete(pushDeviceTable)
        .where(eq(pushDeviceTable.endpoint, device.endpoint))
        .run();
      tx.delete(pushDeviceTable)
        .where(eq(pushDeviceTable.sessionId, sessionId))
        .run();
      tx.insert(pushDeviceTable)
        .values({
          id,
          sessionId,
          transport: device.transport,
          endpoint: device.endpoint,
          keys: device.keys,
          browser: kind.browser,
          system: kind.system,
          locale: isLocaleValid(device.locale) ? device.locale : DEFAULT_LOCALE,
        })
        .run();
    });
    const row = this.#get(id);
    if (row === undefined)
      throw new Error("Push device insert returned no row");
    return toDto(row, sessionId);
  }

  public list(sessionId: string): PushDeviceDto[] {
    this.#dropExpired();
    return this.deps.database
      .select()
      .from(pushDeviceTable)
      .all()
      .map((row) => toDto(row, sessionId));
  }

  public update(
    sessionId: string,
    input: PushDeviceUpdateInput,
  ): Result<
    PushDeviceDto,
    Extract<PushError, { type: "PUSH_DEVICE_NOT_FOUND" }>
  > {
    const row = this.deps.database
      .update(pushDeviceTable)
      .set({ showContent: input.showContent })
      .where(
        and(
          eq(pushDeviceTable.id, input.id),
          eq(pushDeviceTable.sessionId, sessionId),
        ),
      )
      .returning()
      .get();
    return row === undefined
      ? err({ type: "PUSH_DEVICE_NOT_FOUND" })
      : ok(toDto(row, sessionId));
  }

  public delete(
    id: string,
  ): Result<void, Extract<PushError, { type: "PUSH_DEVICE_NOT_FOUND" }>> {
    const deleted = this.deps.database
      .delete(pushDeviceTable)
      .where(eq(pushDeviceTable.id, id))
      .returning({ id: pushDeviceTable.id })
      .get();
    return deleted === undefined
      ? err({ type: "PUSH_DEVICE_NOT_FOUND" })
      : ok(undefined);
  }

  public async notifyMessage(message: MessageDto): Promise<void> {
    if (this.deps.chatPresence.isOpen()) return;
    this.#dropExpired();
    const rows = this.deps.database.select().from(pushDeviceTable).all();
    await Promise.all(
      rows.map((row) =>
        this.#send(row, message).catch((error: unknown) => {
          this.deps.logger.error(
            { err: error, deviceId: row.id },
            "Could not send a push notification",
          );
        }),
      ),
    );
  }

  public async sendTest(
    sessionId: string,
  ): Promise<Result<void, Exclude<PushError, { type: "PUSH_UNAVAILABLE" }>>> {
    this.#dropExpired();
    const row = this.deps.database
      .select()
      .from(pushDeviceTable)
      .where(eq(pushDeviceTable.sessionId, sessionId))
      .get();
    if (row === undefined) return err({ type: "PUSH_DEVICE_NOT_FOUND" });
    const i18n = await createI18n(localeOf(row));
    const payload: PushPayload = {
      title: i18n._(msg`AI Assistant`),
      body: i18n._(msg`Notifications work`),
      tag: `test-${String(Date.now())}`,
      url: "/settings/general",
      silent: false,
    };
    const result = await this.#deliver(row, payload, { urgency: "high" });
    if (result === "gone") this.#deleteRow(row.id);
    return result === "sent" ? ok(undefined) : err({ type: "PUSH_FAILED" });
  }

  async #send(row: PushRow, message: MessageDto): Promise<void> {
    const i18n = await createI18n(localeOf(row));
    const payload: PushPayload = {
      title: i18n._(msg`AI Assistant`),
      body:
        (row.showContent ? messageBody(message.text) : "") ||
        i18n._(msg`New message`),
      tag: message.id,
      url: `/?message=${encodeURIComponent(message.id)}`,
      silent: message.level === "normal",
    };
    const result = await this.#deliver(row, payload, {
      urgency: message.level === "attention" ? "high" : "normal",
    });
    if (result === "gone") {
      this.#deleteRow(row.id);
    } else if (result === "sent") {
      this.deps.database
        .update(pushDeviceTable)
        .set({ lastSentAt: new Date() })
        .where(eq(pushDeviceTable.id, row.id))
        .run();
    }
  }

  #deliver(row: PushRow, payload: PushPayload, options: PushSendOptions) {
    const sender = this.deps.pushSenders[row.transport];
    if (sender === null) return Promise.resolve("failed" as const);
    return sender({ endpoint: row.endpoint, keys: row.keys }, payload, options);
  }

  #dropExpired(): void {
    this.deps.auth.deleteExpiredSessions();
  }

  #get(id: string): PushRow | undefined {
    return this.deps.database
      .select()
      .from(pushDeviceTable)
      .where(eq(pushDeviceTable.id, id))
      .get();
  }

  #deleteRow(id: string): void {
    this.deps.database
      .delete(pushDeviceTable)
      .where(eq(pushDeviceTable.id, id))
      .run();
  }
}

function messageBody(text: string): string {
  const value = text.replace(/\s+/g, " ").trim();
  return value.length <= PUSH_BODY_MAX_LENGTH
    ? value
    : `${value.slice(0, PUSH_BODY_MAX_LENGTH - 1)}…`;
}

function localeOf(row: PushRow) {
  return isLocaleValid(row.locale) ? row.locale : DEFAULT_LOCALE;
}

function toDto(row: PushRow, sessionId: string): PushDeviceDto {
  return {
    id: row.id,
    browser: row.browser,
    system: row.system,
    showContent: row.showContent,
    createdAt: row.createdAt,
    lastSentAt: row.lastSentAt,
    current: row.sessionId === sessionId,
  };
}
