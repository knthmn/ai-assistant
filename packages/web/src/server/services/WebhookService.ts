import { randomBytes } from "node:crypto";

import {
  and,
  asc,
  count,
  desc,
  eq,
  getColumns,
  gt,
  inArray,
  lt,
  min,
  sql,
} from "drizzle-orm";
import { err, ok, type Result } from "neverthrow";
import { v7 } from "uuid";

import {
  findWebhookSecretProblem,
  WEBHOOK_BODY_DEFAULT_BYTES,
  WEBHOOK_BODY_MAX_BYTES,
  WEBHOOK_BODY_MIN_BYTES,
  WEBHOOK_HANDLER_MAX_LENGTH,
  WEBHOOK_NAME_PATTERN,
  WEBHOOK_PURPOSE_MAX_LENGTH,
  WEBHOOK_RATE_DEFAULT_PER_HOUR,
  WEBHOOK_RATE_MAX_PER_HOUR,
  WEBHOOK_SECRET_MAX_LENGTH,
  WEBHOOK_SECRET_MIN_LENGTH,
  WEBHOOKS_MAX,
  type WebhookDto,
  type WebhookIdInput,
  type WebhookRequestState,
  type WebhookSecretInput,
  type WebhookSecretChoice,
  type WebhookSecretProblem,
  type WebhookSecretSource,
} from "@/definitions/webhook.defn";
import type { Cradle } from "@/server/cradle";
import {
  webhookRequestTable,
  webhookTable,
} from "@/server/database/webhook.schema";

export const WEBHOOK_RATE_WINDOW_MS = 60 * 60 * 1000;
export const WEBHOOK_TOKEN_BYTES = 32;
export const WEBHOOK_RETENTION_MS = 30 * 24 * 60 * 60 * 1000;
export const WEBHOOK_UPLOADS_PER_WEBHOOK_MAX = 4;
const UPLOAD_BUSY_RETRY_SECONDS = 1;
const FINISHED_STATES: WebhookRequestState[] = ["delivered", "dropped"];

type WebhookRow = typeof webhookTable.$inferSelect;
type WebhookRequestRow = typeof webhookRequestTable.$inferSelect;

export type WebhookDetails = WebhookDto & {
  maxBodyBytes: number;
  maxRequestsPerHour: number;
  handler: string;
  secret: string | undefined;
};

type WebhookTarget = {
  id: string;
  name: string;
  purpose: string;
  handler: string;
  secret: string | undefined;
};

export type StoredWebhookRequest = Omit<WebhookRequestRow, "body"> & {
  body: Uint8Array;
};

type WebhookRequestSummary = Omit<StoredWebhookRequest, "body">;

export type WebhookCreateInput = {
  name: string;
  purpose: string;
  handler?: string | undefined;
  maxBodyBytes?: number | undefined;
  maxRequestsPerHour?: number | undefined;
  secret?: WebhookSecretChoice | undefined;
  secretValue?: string | undefined;
};

export type WebhookUpdateInput = {
  [K in keyof Omit<WebhookCreateInput, "name">]?:
    | WebhookCreateInput[K]
    | undefined;
} & { name: string };

type WebhookNotFound = { type: "WEBHOOK_NOT_FOUND" };

export type WebhookConfigError =
  | { type: "INVALID_WEBHOOK"; data: { message: string } }
  | { type: "WEBHOOK_NAME_TAKEN" }
  | WebhookNotFound
  | { type: "TOO_MANY_WEBHOOKS" };

type WebhookSecretError =
  | WebhookNotFound
  | { type: "SECRET_MANAGED_BY_AGENT" }
  | { type: "INVALID_WEBHOOK_SECRET"; data: { problem: WebhookSecretProblem } };

export type WebhookReceiveInput = {
  token: string;
  method: string;
  query: string;
  headers: [string, string][];
  contentLength: number | undefined;
  body: AsyncIterable<Uint8Array> | null;
};

type UserSecretChangeError = Exclude<
  WebhookSecretError,
  { type: "INVALID_WEBHOOK_SECRET" }
>;

type WebhookReceiveError =
  | WebhookNotFound
  | { type: "BODY_TOO_LARGE" }
  | { type: "RATE_LIMITED"; data: { retryAfterSeconds: number } };

export class WebhookService {
  #uploads = new Map<string, number>();
  constructor(private deps: Cradle) {}

  public list(): WebhookDto[] {
    return this.#rows().map((row) => toDto(row, this.deps.appOrigin));
  }

  public details(): WebhookDetails[] {
    return this.#rows().map((row) => this.#details(row));
  }

  public create(
    input: WebhookCreateInput,
  ): Result<
    { webhook: WebhookDetails; generatedSecret: string | undefined },
    WebhookConfigError
  > {
    if (!WEBHOOK_NAME_PATTERN.test(input.name)) {
      return invalid(
        `A name matches ${WEBHOOK_NAME_PATTERN.source}: lowercase letters, digits and dashes, starting with a letter or digit.`,
      );
    }
    const settings = validateSettings({
      purpose: input.purpose,
      handler: input.handler ?? "",
      maxBodyBytes: input.maxBodyBytes ?? WEBHOOK_BODY_DEFAULT_BYTES,
      maxRequestsPerHour:
        input.maxRequestsPerHour ?? WEBHOOK_RATE_DEFAULT_PER_HOUR,
    });
    if (settings.isErr()) return err(settings.error);
    const secret = resolveSecret(input.secret, input.secretValue);
    if (secret.isErr()) return err(secret.error);

    const { database } = this.deps;
    return database.transaction(
      (
        tx,
      ): Result<
        { webhook: WebhookDetails; generatedSecret: string | undefined },
        WebhookConfigError
      > => {
        const taken = tx
          .select({ id: webhookTable.id })
          .from(webhookTable)
          .where(eq(webhookTable.name, input.name))
          .get();
        if (taken !== undefined) return err({ type: "WEBHOOK_NAME_TAKEN" });
        const total =
          tx.select({ total: count() }).from(webhookTable).get()?.total ?? 0;
        if (total >= WEBHOOKS_MAX) return err({ type: "TOO_MANY_WEBHOOKS" });

        const id = v7();
        const now = new Date();
        const row = tx
          .insert(webhookTable)
          .values({
            id,
            name: input.name,
            token: randomBytes(WEBHOOK_TOKEN_BYTES).toString("base64url"),
            ...settings.value,
            requestCount: 0,
            ...this.#secretColumns(id, secret.value, now),
            updatedAt: now,
          })
          .returning()
          .get();
        return ok({
          webhook: this.#details(row),
          generatedSecret:
            // bearer:disable javascript_lang_observable_timing
            input.secret === "generate" ? secret.value.value : undefined,
        });
      },
    );
  }

  public update(
    input: WebhookUpdateInput,
  ): Result<
    { webhook: WebhookDetails; generatedSecret: string | undefined },
    WebhookConfigError
  > {
    const row = this.#byName(input.name);
    if (row === undefined) return err({ type: "WEBHOOK_NOT_FOUND" });
    const settings = validateSettings({
      purpose: input.purpose ?? row.purpose,
      handler: input.handler ?? row.handler,
      maxBodyBytes: input.maxBodyBytes ?? row.maxBodyBytes,
      maxRequestsPerHour: input.maxRequestsPerHour ?? row.maxRequestsPerHour,
    });
    if (settings.isErr()) return err(settings.error);
    const changesSecret =
      input.secret !== undefined || input.secretValue !== undefined;
    const secret = changesSecret
      ? resolveSecret(input.secret, input.secretValue)
      : ok(undefined);
    if (secret.isErr()) return err(secret.error);
    const now = new Date();
    const keepsUserSecret =
      // bearer:disable javascript_lang_observable_timing
      input.secret === "user" && row.secretSource === "user";
    const updated = this.deps.database
      .update(webhookTable)
      .set({
        ...settings.value,
        ...(secret.value === undefined || keepsUserSecret
          ? {}
          : this.#secretColumns(row.id, secret.value, now)),
        updatedAt: now,
      })
      .where(eq(webhookTable.id, row.id))
      .returning()
      .get();
    if (updated === undefined) return err({ type: "WEBHOOK_NOT_FOUND" });
    return ok({
      webhook: this.#details(updated),
      generatedSecret:
        // bearer:disable javascript_lang_observable_timing
        input.secret === "generate" ? secret.value?.value : undefined,
    });
  }

  public delete(input: WebhookIdInput): Result<void, WebhookNotFound> {
    const deleted = this.deps.database
      .delete(webhookTable)
      .where(eq(webhookTable.id, input.id))
      .returning({ id: webhookTable.id })
      .get();
    return deleted === undefined
      ? err({ type: "WEBHOOK_NOT_FOUND" })
      : ok(undefined);
  }

  public deleteByName(name: string): Result<void, WebhookNotFound> {
    const row = this.#byName(name);
    if (row === undefined) return err({ type: "WEBHOOK_NOT_FOUND" });
    return this.delete({ id: row.id });
  }

  public setUserSecret(
    input: WebhookSecretInput,
  ): Result<WebhookDto, WebhookSecretError> {
    const problem = findWebhookSecretProblem(input.value);
    if (problem !== undefined) {
      return err({ type: "INVALID_WEBHOOK_SECRET", data: { problem } });
    }
    return this.#changeUserSecret(input.id, (row, now) => ({
      secretSource: "user",
      encryptedSecret: this.deps.secretCipher.encrypt(
        input.value,
        identity(row.id),
      ),
      secretSetAt: now,
    }));
  }

  public deleteUserSecret(
    input: WebhookIdInput,
  ): Result<WebhookDto, UserSecretChangeError> {
    return this.#changeUserSecret(input.id, () => ({
      encryptedSecret: null,
      secretSetAt: null,
    }));
  }

  public verifySecrets(): void {
    for (const row of this.#rows()) {
      this.#decrypt(row);
    }
  }

  public async receive(
    input: WebhookReceiveInput,
  ): Promise<Result<{ requestId: string }, WebhookReceiveError>> {
    const row = this.#byToken(input.token);
    if (row === undefined) return err({ type: "WEBHOOK_NOT_FOUND" });
    const now = new Date();
    const window = this.#window(row, now);
    const uploads = this.#uploads.get(row.id) ?? 0;
    const remaining = row.maxRequestsPerHour - window.total;
    if (remaining <= 0) return err(rateLimited(window, now));
    if (uploads >= Math.min(remaining, WEBHOOK_UPLOADS_PER_WEBHOOK_MAX)) {
      return err({
        type: "RATE_LIMITED",
        data: { retryAfterSeconds: UPLOAD_BUSY_RETRY_SECONDS },
      });
    }
    if (
      input.contentLength !== undefined &&
      input.contentLength > row.maxBodyBytes
    ) {
      return err({ type: "BODY_TOO_LARGE" });
    }
    this.#uploads.set(row.id, uploads + 1);
    let body: Uint8Array | undefined;
    try {
      body = await readLimited(input.body, row.maxBodyBytes);
    } finally {
      const left = (this.#uploads.get(row.id) ?? 1) - 1;
      if (left === 0) this.#uploads.delete(row.id);
      else this.#uploads.set(row.id, left);
    }
    if (body === undefined) return err({ type: "BODY_TOO_LARGE" });
    const stored = body;

    const { database } = this.deps;
    return database.transaction(
      (tx): Result<{ requestId: string }, WebhookReceiveError> => {
        const current = tx
          .select()
          .from(webhookTable)
          .where(eq(webhookTable.id, row.id))
          .get();
        if (current === undefined) return err({ type: "WEBHOOK_NOT_FOUND" });
        const receivedAt = new Date();
        const windowNow = this.#window(current, receivedAt, tx);
        if (windowNow.total >= current.maxRequestsPerHour) {
          return err(rateLimited(windowNow, receivedAt));
        }
        const requestId = v7();
        tx.insert(webhookRequestTable)
          .values({
            id: requestId,
            webhookId: current.id,
            receivedAt,
            method: input.method,
            query: input.query,
            headers: input.headers,
            body: Buffer.from(
              stored.buffer,
              stored.byteOffset,
              stored.byteLength,
            ),
            bodySize: stored.byteLength,
            state: "pending",
          })
          .run();
        tx.update(webhookTable)
          .set({
            requestCount: sql`${webhookTable.requestCount} + 1`,
            lastRequestAt: receivedAt,
          })
          .where(eq(webhookTable.id, current.id))
          .run();
        return ok({ requestId });
      },
    );
  }

  public target(webhookId: string): WebhookTarget | undefined {
    const row = this.deps.database
      .select()
      .from(webhookTable)
      .where(eq(webhookTable.id, webhookId))
      .get();
    if (row === undefined) return undefined;
    return {
      id: row.id,
      name: row.name,
      purpose: row.purpose,
      handler: row.handler,
      secret: this.#decrypt(row),
    };
  }

  public targetByName(name: string): WebhookTarget | undefined {
    const row = this.#byName(name);
    return row === undefined ? undefined : this.target(row.id);
  }

  public request(id: string): StoredWebhookRequest | undefined {
    const row = this.deps.database
      .select()
      .from(webhookRequestTable)
      .where(eq(webhookRequestTable.id, id))
      .get();
    return row === undefined ? undefined : toStoredRequest(row);
  }

  public recentRequests(
    name: string,
    limit: number,
  ): Result<WebhookRequestSummary[], WebhookNotFound> {
    const row = this.#byName(name);
    if (row === undefined) return err({ type: "WEBHOOK_NOT_FOUND" });
    const { body: _body, ...columns } = getColumns(webhookRequestTable);
    return ok(
      this.deps.database
        .select(columns)
        .from(webhookRequestTable)
        .where(eq(webhookRequestTable.webhookId, row.id))
        .orderBy(desc(webhookRequestTable.id))
        .limit(limit)
        .all(),
    );
  }

  public nextUnfinished(): StoredWebhookRequest | undefined {
    const row = this.deps.database
      .select()
      .from(webhookRequestTable)
      .where(inArray(webhookRequestTable.state, ["pending", "queued"]))
      .orderBy(asc(webhookRequestTable.id))
      .limit(1)
      .get();
    return row === undefined ? undefined : toStoredRequest(row);
  }

  public markQueued(
    id: string,
    outcome: { note: string | null; handlerError: string | null },
  ): void {
    this.#setState(id, { state: "queued", ...outcome });
  }

  public markDropped(id: string, note: string | null): void {
    this.#setState(id, { state: "dropped", note, handlerError: null });
  }

  public markDelivered(id: string): void {
    this.#setState(id, { state: "delivered" });
  }

  public prune(now: Date, batchSize: number): number {
    const { database } = this.deps;
    const batch = database
      .select({ id: webhookRequestTable.id })
      .from(webhookRequestTable)
      .where(
        and(
          inArray(webhookRequestTable.state, FINISHED_STATES),
          lt(
            webhookRequestTable.receivedAt,
            new Date(now.getTime() - WEBHOOK_RETENTION_MS),
          ),
        ),
      )
      .limit(batchSize);
    return Number(
      database
        .delete(webhookRequestTable)
        .where(inArray(webhookRequestTable.id, batch))
        .run().changes,
    );
  }

  #setState(
    id: string,
    values: Partial<Pick<WebhookRequestRow, "state" | "note" | "handlerError">>,
  ) {
    this.deps.database
      .update(webhookRequestTable)
      .set(values)
      .where(eq(webhookRequestTable.id, id))
      .run();
  }

  #window(
    row: WebhookRow,
    now: Date,
    database: Pick<Cradle["database"], "select"> = this.deps.database,
  ): RateWindow {
    const since = new Date(now.getTime() - WEBHOOK_RATE_WINDOW_MS);
    const window = database
      .select({
        total: count(),
        oldest: min(webhookRequestTable.receivedAt),
      })
      .from(webhookRequestTable)
      .where(
        and(
          eq(webhookRequestTable.webhookId, row.id),
          gt(webhookRequestTable.receivedAt, since),
        ),
      )
      .get();
    return {
      total: window?.total ?? 0,
      oldest:
        window?.oldest === null || window?.oldest === undefined
          ? undefined
          : Number(window.oldest),
    };
  }

  #changeUserSecret(
    id: string,
    change: (row: WebhookRow, now: Date) => Partial<WebhookRow>,
  ): Result<WebhookDto, UserSecretChangeError> {
    const { database } = this.deps;
    return database.transaction(
      (tx): Result<WebhookDto, UserSecretChangeError> => {
        const row = tx
          .select()
          .from(webhookTable)
          .where(eq(webhookTable.id, id))
          .get();
        if (row === undefined) return err({ type: "WEBHOOK_NOT_FOUND" });
        if (row.secretSource === "agent") {
          return err({ type: "SECRET_MANAGED_BY_AGENT" });
        }
        const now = new Date();
        const updated = tx
          .update(webhookTable)
          .set({ ...change(row, now), updatedAt: now })
          .where(eq(webhookTable.id, id))
          .returning()
          .get();
        if (updated === undefined) return err({ type: "WEBHOOK_NOT_FOUND" });
        return ok(toDto(updated, this.deps.appOrigin));
      },
    );
  }

  #secretColumns(
    id: string,
    secret: ResolvedSecret,
    now: Date,
  ): Pick<WebhookRow, "secretSource" | "encryptedSecret" | "secretSetAt"> {
    return {
      secretSource: secret.source,
      encryptedSecret:
        secret.value === undefined
          ? null
          : this.deps.secretCipher.encrypt(secret.value, identity(id)),
      secretSetAt: secret.value === undefined ? null : now,
    };
  }

  #decrypt(row: WebhookRow): string | undefined {
    return row.encryptedSecret === null
      ? undefined
      : this.deps.secretCipher.decrypt(row.encryptedSecret, identity(row.id));
  }

  #details(row: WebhookRow): WebhookDetails {
    return {
      ...toDto(row, this.deps.appOrigin),
      maxBodyBytes: row.maxBodyBytes,
      maxRequestsPerHour: row.maxRequestsPerHour,
      handler: row.handler,
      secret: row.secretSource === "agent" ? this.#decrypt(row) : undefined,
    };
  }

  #rows(): WebhookRow[] {
    return this.deps.database
      .select()
      .from(webhookTable)
      .orderBy(asc(webhookTable.name))
      .all();
  }

  #byName(name: string): WebhookRow | undefined {
    return this.deps.database
      .select()
      .from(webhookTable)
      .where(eq(webhookTable.name, name))
      .get();
  }

  #byToken(token: string): WebhookRow | undefined {
    return this.deps.database
      .select()
      .from(webhookTable)
      .where(eq(webhookTable.token, token))
      .get();
  }
}

type RateWindow = { total: number; oldest: number | undefined };

function rateLimited(
  window: RateWindow,
  now: Date,
): Extract<WebhookReceiveError, { type: "RATE_LIMITED" }> {
  const oldest = window.oldest ?? now.getTime();
  const retryAfterMs = oldest + WEBHOOK_RATE_WINDOW_MS - now.getTime();
  return {
    type: "RATE_LIMITED",
    data: { retryAfterSeconds: Math.max(1, Math.ceil(retryAfterMs / 1000)) },
  };
}

type ResolvedSecret = {
  source: WebhookSecretSource;
  value: string | undefined;
};

function resolveSecret(
  choice: WebhookSecretChoice | undefined,
  value: string | undefined,
): Result<ResolvedSecret, WebhookConfigError> {
  if (value !== undefined) {
    if (choice !== undefined) {
      return invalid("Give either secret or secretValue, not both.");
    }
    const problem = findWebhookSecretProblem(value);
    if (problem !== undefined) {
      return invalid(
        `A signing secret has ${String(WEBHOOK_SECRET_MIN_LENGTH)} to ${String(WEBHOOK_SECRET_MAX_LENGTH)} characters. Use the value the provider gave you.`,
      );
    }
    return ok({ source: "agent", value });
  }
  switch (choice) {
    case "generate":
      return ok({ source: "agent", value: randomBytes(32).toString("hex") });
    case "user":
      return ok({ source: "user", value: undefined });
    case "none":
    case undefined:
      return ok({ source: "none", value: undefined });
  }
}

function validateSettings(input: {
  purpose: string;
  handler: string;
  maxBodyBytes: number;
  maxRequestsPerHour: number;
}): Result<
  {
    purpose: string;
    handler: string;
    maxBodyBytes: number;
    maxRequestsPerHour: number;
  },
  WebhookConfigError
> {
  const purpose = input.purpose.trim();
  if (purpose === "" || purpose.length > WEBHOOK_PURPOSE_MAX_LENGTH) {
    return invalid(
      `A purpose has 1 to ${String(WEBHOOK_PURPOSE_MAX_LENGTH)} characters.`,
    );
  }
  if (input.handler.length > WEBHOOK_HANDLER_MAX_LENGTH) {
    return invalid(
      `A handler has at most ${String(WEBHOOK_HANDLER_MAX_LENGTH)} characters.`,
    );
  }
  if (
    !Number.isInteger(input.maxBodyBytes) ||
    input.maxBodyBytes < WEBHOOK_BODY_MIN_BYTES ||
    input.maxBodyBytes > WEBHOOK_BODY_MAX_BYTES
  ) {
    return invalid(
      `maxBodyBytes is an integer from ${String(WEBHOOK_BODY_MIN_BYTES)} to ${String(WEBHOOK_BODY_MAX_BYTES)}.`,
    );
  }
  if (
    !Number.isInteger(input.maxRequestsPerHour) ||
    input.maxRequestsPerHour < 1 ||
    input.maxRequestsPerHour > WEBHOOK_RATE_MAX_PER_HOUR
  ) {
    return invalid(
      `maxRequestsPerHour is an integer from 1 to ${String(WEBHOOK_RATE_MAX_PER_HOUR)}.`,
    );
  }
  return ok({ ...input, purpose });
}

function invalid(message: string): Result<never, WebhookConfigError> {
  return err({ type: "INVALID_WEBHOOK", data: { message } });
}

async function readLimited(
  body: AsyncIterable<Uint8Array> | null,
  limit: number,
): Promise<Uint8Array | undefined> {
  if (body === null) return new Uint8Array();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for await (const chunk of body) {
    size += chunk.byteLength;
    if (size > limit) return undefined;
    chunks.push(chunk);
  }
  const result = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    result.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return result;
}

function identity(id: string): string {
  return `webhook:${id}`;
}

function webhookUrl(appOrigin: string, token: string): string {
  return `${appOrigin.replace(/\/+$/, "")}/api/webhooks/${token}`;
}

function toDto(row: WebhookRow, appOrigin: string): WebhookDto {
  return {
    id: row.id,
    name: row.name,
    purpose: row.purpose,
    url: webhookUrl(appOrigin, row.token),
    secretSource: row.secretSource,
    secretSet: row.encryptedSecret !== null,
    secretSetAt: row.secretSetAt,
    requestCount: row.requestCount,
    lastRequestAt: row.lastRequestAt,
    createdAt: row.createdAt,
  };
}

function toStoredRequest(row: WebhookRequestRow): StoredWebhookRequest {
  return {
    ...row,
    body: new Uint8Array(
      row.body.buffer,
      row.body.byteOffset,
      row.body.byteLength,
    ),
  };
}
