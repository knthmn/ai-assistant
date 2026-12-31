import { asc, count, eq } from "drizzle-orm";
import { err, ok, type Result } from "neverthrow";
import { v7 } from "uuid";

import {
  type MailFilters,
  type NotionWatchEvent,
  PushSetup,
  type PushSetupInput,
  WATCH_FILTER_VALUE_MAX_LENGTH,
  WATCH_FILTER_VALUES_MAX,
  WATCH_FOLDERS_MAX,
  WATCH_INSTRUCTION_MAX_LENGTH,
  WATCH_NAME_MAX_LENGTH,
  type WatchDto,
  WATCHES_MAX,
  type WatchListDto,
} from "@/definitions/watch.defn";
import { redactErrorForLog } from "@/server/agent/redaction";
import {
  ClientError,
  type ProviderRequest,
} from "@/server/connections/clients/contracts";
import {
  authorize,
  providerRequest,
} from "@/server/connections/providerRequest";
import type { Cradle } from "@/server/cradle";
import { watchSourceTable, watchTable } from "@/server/database/watch.schema";
import { gmailPush } from "@/server/watches/gmail";
import { gmailPushEndpoint } from "@/server/watches/gmailPushEndpoint";
import { normalizePhrase, normalizeSender } from "@/server/watches/mailFilters";
import { checkNotionPage } from "@/server/watches/notionEvent";
import { dropPending, subscription } from "@/server/watches/notionStore";
import type { WatchProvider } from "@/server/watches/provider";
import { watchProviders } from "@/server/watches/providers";
import {
  bold,
  escapeMarkdown,
  forgetWithoutWatches,
  isRejected,
  touchSource,
  updateSource,
  type WatchConnection,
  watchConnections,
  watchDto,
  type WatchRow,
  watchSource,
} from "@/server/watches/store";

export type WatchChanges = {
  event?: WatchDto["event"] | undefined;
  page?: string | undefined;
  name?: string | undefined;
  instruction?: string | undefined;
  folders?: string[] | undefined;
  from?: string[] | undefined;
  to?: string[] | undefined;
  subject?: string[] | undefined;
};
export type WatchError =
  | { type: "INVALID_WATCH"; data: { message: string } }
  | { type: "TOO_MANY_WATCHES" }
  | { type: "WATCH_NOT_FOUND" };
export type PushError =
  | { type: "CONNECTION_NOT_FOUND" }
  | { type: "PUSH_TOPIC_REJECTED" }
  | { type: "PUSH_UNAVAILABLE" };

export class WatchService {
  constructor(private deps: Cradle) {}

  public list(): WatchListDto {
    const { database, appOrigin } = this.deps;
    const connections = watchConnections(database);
    const sources = new Map(
      database
        .select()
        .from(watchSourceTable)
        .all()
        .map((source) => [source.integrationId, source]),
    );
    return {
      watches: database
        .select()
        .from(watchTable)
        .orderBy(asc(watchTable.name), asc(watchTable.id))
        .all()
        .flatMap((row) => {
          const connection = connections.get(row.integrationId);
          return connection === undefined ? [] : [watchDto(row, connection)];
        }),
      delayedOutlook: [...sources.values()]
        .filter((row) => row.pushProblem === "outlook")
        .map((row) => row.integrationId),
      sources: [...connections.values()]
        .filter((item) => item.provider === "google")
        .map(({ id: connectionId }) => {
          const source = sources.get(connectionId);
          return {
            connectionId,
            endpoint: gmailPushEndpoint(appOrigin, connectionId),
            push:
              source?.topic == null || source.serviceAccount === null
                ? null
                : {
                    topic: source.topic,
                    serviceAccount: source.serviceAccount,
                    problem:
                      source.pushProblem === "outlook"
                        ? null
                        : source.pushProblem,
                  },
          };
        }),
    };
  }

  public async create(
    ref: string,
    input: WatchChanges,
    signal?: AbortSignal,
  ): Promise<Result<WatchDto, WatchError>> {
    const { database } = this.deps;
    const text = validateText({
      name: input.name ?? "",
      instruction: input.instruction ?? "",
    });
    if (text.isErr()) return err(text.error);
    if (input.event === "notion.comment" || input.event === "notion.edit") {
      return this.#saveNotion(
        ref,
        input.event,
        input,
        text.value,
        undefined,
        signal,
      );
    }
    if (input.page !== undefined)
      return invalid("A page requires event notion.comment or notion.edit.");
    const filters = validateFilters(input);
    if (filters.isErr()) return err(filters.error);
    return this.#save(async () => {
      const { row } = authorize(this.deps, ref, "mail", ["read"]);
      const { provider, request } = this.#client(ref, signal);
      const folders = await resolveFolders(
        provider,
        request,
        input.folders ?? [],
      );
      const position = await provider.position(request);
      return database.transaction((): Result<WatchDto, WatchError> => {
        authorize(this.deps, ref, "mail", ["read"]);
        if (this.#full()) return err({ type: "TOO_MANY_WATCHES" });
        const now = new Date();
        const created = database
          .insert(watchTable)
          .values({
            id: v7(),
            integrationId: row.id,
            startPosition: position,
            event: "mail.new",
            ...text.value,
            filters: {
              folders,
              from: [],
              to: [],
              subject: [],
              ...filters.value,
            },
            folderMissing: false,
            createdAt: now,
            updatedAt: now,
          })
          .returning()
          .get();
        touchSource(database, row.id);
        if (watchSource(database, row.id)?.position == null)
          updateSource(database, row.id, {
            position,
            since: now,
            checkedAt: now,
          });
        const connection = this.#connection(row.id);
        this.#log(
          `Created the watch ${bold(created.name)} on ${escapeMarkdown(connection.account)}.`,
        );
        return ok(watchDto(created, connection));
      });
    });
  }

  public async update(
    id: string,
    input: WatchChanges,
    signal?: AbortSignal,
  ): Promise<Result<WatchDto, WatchError>> {
    const { database } = this.deps;
    const text = validateText(input);
    if (text.isErr()) return err(text.error);
    const before = this.#row(id);
    if (before === undefined) return err({ type: "WATCH_NOT_FOUND" });
    if (input.event !== undefined)
      return invalid("The event of a watch cannot change. Create a new watch.");
    const { ref } = this.#connection(before.integrationId);
    if (before.event !== "mail.new")
      return this.#saveNotion(
        ref,
        before.event,
        input,
        text.value,
        before,
        signal,
      );
    if (input.page !== undefined)
      return invalid("Mail watches have no page filter.");
    const filters = validateFilters(input);
    if (filters.isErr()) return err(filters.error);
    return this.#save(async () => {
      authorize(this.deps, ref, "mail", ["read"]);
      const { provider, request } = this.#client(ref, signal);
      const folders =
        input.folders === undefined
          ? undefined
          : await resolveFolders(provider, request, input.folders);
      return database.transaction((): Result<WatchDto, WatchError> => {
        const row = this.#row(id);
        if (row === undefined) return err({ type: "WATCH_NOT_FOUND" });
        authorize(this.deps, ref, "mail", ["read"]);
        const changed = database
          .update(watchTable)
          .set({
            ...text.value,
            filters: {
              ...row.filters,
              ...filters.value,
              ...(folders === undefined ? {} : { folders }),
            },
            ...(folders === undefined
              ? {}
              : { folderMissing: false, checkFailures: 0 }),
            updatedAt: new Date(),
          })
          .where(eq(watchTable.id, id))
          .returning()
          .get();
        touchSource(database, row.integrationId);
        this.#log(`Edited the watch ${bold(changed.name)}.`);
        return ok(watchDto(changed, this.#connection(row.integrationId)));
      });
    });
  }

  #full() {
    return (
      (this.deps.database.select({ total: count() }).from(watchTable).get()
        ?.total ?? 0) >= WATCHES_MAX
    );
  }

  #saveNotion(
    ref: string,
    event: NotionWatchEvent,
    input: WatchChanges,
    text: WatchText,
    before: WatchRow | undefined,
    signal?: AbortSignal,
  ): Promise<Result<WatchDto, WatchError>> {
    const { database } = this.deps;
    return this.#save(async () => {
      if (
        input.folders !== undefined ||
        input.from !== undefined ||
        input.to !== undefined ||
        input.subject !== undefined
      )
        return invalid("A Notion watch takes one page and no mail filters.");
      const target =
        input.page ??
        (before && "page" in before.filters
          ? before.filters.page.id
          : undefined);
      if (!target) return invalid("Give one page link or ID.");
      const { row } = authorize(this.deps, ref, "notion", ["read"]);
      const setup = subscription(database, row.id);
      if (!setup?.enabledAt)
        return invalid(
          "Ask the user to set up watches on this connection in Settings > Account and Secrets.",
        );
      const page = await checkNotionPage(
        providerRequest(this.deps, ref, "notion", ["read"], signal),
        target,
        event,
      );
      return database.transaction((): Result<WatchDto, WatchError> => {
        authorize(this.deps, ref, "notion", ["read"]);
        if (subscription(database, row.id)?.revision !== setup.revision)
          return invalid(
            "Watch setup changed. Check the connection and try again.",
          );
        const connection = this.#connection(row.id);
        const now = new Date();
        const startPosition = String(now.getTime());
        if (!before) {
          if (this.#full()) return err({ type: "TOO_MANY_WATCHES" });
          if (!text.name || !text.instruction)
            return invalid("Give a name and instruction.");
          const created = database
            .insert(watchTable)
            .values({
              id: v7(),
              integrationId: row.id,
              startPosition,
              event,
              name: text.name,
              instruction: text.instruction,
              filters: { page },
              folderMissing: false,
              createdAt: now,
              updatedAt: now,
            })
            .returning()
            .get();
          this.#log(
            `Created the watch ${bold(created.name)} on ${escapeMarkdown(connection.account)}.`,
          );
          return ok(watchDto(created, connection));
        }
        const current = this.#row(before.id);
        if (!current) return err({ type: "WATCH_NOT_FOUND" });
        if (
          !("page" in current.filters) ||
          !("page" in before.filters) ||
          current.filters.page.id !== before.filters.page.id
        )
          return invalid("The watch changed. List watches and try again.");
        const moved = page.id !== current.filters.page.id;
        const paused =
          current.notionProblem === "page" ||
          current.notionProblem === "comments";
        if (moved || paused) dropPending(database, current.id);
        const changed = database
          .update(watchTable)
          .set({
            ...text,
            filters: { page },
            updatedAt: now,
            ...(moved || paused ? { startPosition, notionProblem: null } : {}),
            ...(moved ? { lastMatchAt: null } : {}),
          })
          .where(eq(watchTable.id, current.id))
          .returning()
          .get();
        this.#log(`Edited the watch ${bold(changed.name)}.`);
        return ok(watchDto(changed, connection));
      });
    });
  }

  public async retryNotion(id: string): Promise<Result<void, WatchError>> {
    const before = this.#row(id);
    if (!before || before.event === "mail.new")
      return err({ type: "WATCH_NOT_FOUND" });
    if (before.notionProblem !== "page" && before.notionProblem !== "comments")
      return invalid("Watch is not paused.");
    const result = await this.update(id, {});
    return result.map(() => undefined);
  }

  public dismissNotion(id: string): void {
    const { database } = this.deps;
    if (this.#row(id)?.notionProblem === "missed")
      database
        .update(watchTable)
        .set({ notionProblem: null })
        .where(eq(watchTable.id, id))
        .run();
  }

  public async delete(
    id: string,
  ): Promise<Result<{ name: string }, { type: "WATCH_NOT_FOUND" }>> {
    const { database, watchCheck, watchDelivery } = this.deps;
    const deleted = database.transaction(() => {
      const row = database
        .delete(watchTable)
        .where(eq(watchTable.id, id))
        .returning()
        .get();
      if (row === undefined) return undefined;
      const last =
        row.event === "mail.new" &&
        forgetWithoutWatches(database, row.integrationId);
      this.#log(`Deleted the watch ${bold(row.name)}.`);
      return { ...row, last };
    });
    if (deleted === undefined) return err({ type: "WATCH_NOT_FOUND" });
    if (deleted.event === "mail.new") watchCheck.request(deleted.integrationId);
    await watchDelivery.withdraw(
      deleted.last ? { connectionId: deleted.integrationId } : { watchId: id },
    );
    return ok({ name: deleted.name });
  }

  public async setPush({
    connectionId,
    ...input
  }: PushSetupInput): Promise<Result<void, PushError>> {
    const { database, watchCheck } = this.deps;
    const setup = PushSetup.safeParse(input);
    if (!setup.success) return err({ type: "PUSH_TOPIC_REJECTED" });
    const connection = watchConnections(database).get(connectionId);
    if (connection?.provider !== "google")
      return err({ type: "CONNECTION_NOT_FOUND" });
    const result = await watchCheck.exclusive(
      connectionId,
      async (): Promise<Result<void, PushError>> => {
        try {
          const { request } = this.#client(connection.ref);
          await gmailPush.register(request, setup.data.topic);
        } catch (error) {
          if (isRejected(error)) return err({ type: "PUSH_TOPIC_REJECTED" });
          this.#logError(error, "Could not set up faster mail delivery");
          return err({ type: "PUSH_UNAVAILABLE" });
        }
        database.transaction(() => {
          if (!watchConnections(database).has(connectionId)) return;
          touchSource(database, connectionId);
          updateSource(database, connectionId, {
            ...setup.data,
            registeredAt: new Date(),
            pushProblem: null,
          });
        });
        return ok(undefined);
      },
    );
    watchCheck.request(connectionId);
    return result;
  }

  public removePush(connectionId: string): void {
    const { database, watchCheck } = this.deps;
    if (watchConnections(database).get(connectionId)?.provider !== "google")
      return;
    updateSource(database, connectionId, {
      topic: null,
      serviceAccount: null,
      pushProblem: null,
    });
    watchCheck.request(connectionId);
  }

  async #save(
    work: () => Promise<Result<WatchDto, WatchError>>,
  ): Promise<Result<WatchDto, WatchError>> {
    try {
      const saved = await work();
      if (saved.isOk() && saved.value.event === "mail.new")
        this.deps.watchCheck.request(saved.value.connection.id);
      return saved;
    } catch (error) {
      if (error instanceof ClientError) return invalid(error.message);
      this.#logError(error, "Could not save a watch");
      return invalid("Could not reach the provider. Try again later.");
    }
  }

  #client(ref: string, signal?: AbortSignal) {
    const { row } = authorize(this.deps, ref, "mail", ["read"]);
    const provider = watchProviders[row.connection?.provider ?? "google"];
    if (!provider)
      throw new ClientError("Watches are not available on this connection.");
    return {
      provider,
      request: providerRequest(
        this.deps,
        ref,
        provider.service,
        ["read"],
        signal,
      ),
    };
  }

  #row(id: string): WatchRow | undefined {
    return this.deps.database
      .select()
      .from(watchTable)
      .where(eq(watchTable.id, id))
      .get();
  }

  #connection(id: string): WatchConnection {
    const connection = watchConnections(this.deps.database, id).get(id);
    if (connection === undefined) throw new Error("Missing watch connection");
    return connection;
  }

  #log(text: string): void {
    this.deps.activity.append({ level: "info", text });
  }

  #logError(error: unknown, message: string): void {
    this.deps.logger.warn(
      { err: redactErrorForLog(this.deps.redactor, error) },
      message,
    );
  }
}

function invalid(message: string) {
  return err({ type: "INVALID_WATCH" as const, data: { message } });
}

type WatchText = Pick<WatchChanges, "name" | "instruction">;

function validateText<T extends WatchText>(
  input: T,
): Result<{ [K in keyof T & keyof WatchText]: T[K] }, WatchError> {
  const name = input.name?.replaceAll(/\s+/gu, " ").trim();
  const instruction = input.instruction?.trim();
  if (name === "") return invalid("A watch needs a name.");
  if (instruction === "") return invalid("A watch needs an instruction.");
  if ((name?.length ?? 0) > WATCH_NAME_MAX_LENGTH)
    return invalid(
      `A name has at most ${String(WATCH_NAME_MAX_LENGTH)} characters.`,
    );
  if ((instruction?.length ?? 0) > WATCH_INSTRUCTION_MAX_LENGTH)
    return invalid(
      `An instruction has at most ${String(WATCH_INSTRUCTION_MAX_LENGTH)} characters.`,
    );
  return ok({
    ...(name === undefined ? {} : { name }),
    ...(instruction === undefined ? {} : { instruction }),
  } as { [K in keyof T & keyof WatchText]: T[K] });
}

async function resolveFolders(
  provider: WatchProvider,
  request: ProviderRequest,
  names: string[],
) {
  if (names.length > WATCH_FOLDERS_MAX || names.some((name) => !name.trim()))
    throw new ClientError(
      `Choose up to ${String(WATCH_FOLDERS_MAX)} folders. Use mail_search with labels to list them.`,
    );
  const resolved = await provider.folders(
    request,
    names.length ? names.map((name) => name.trim()) : ["Inbox"],
  );
  return [...new Map(resolved.map((folder) => [folder.id, folder])).values()];
}

function validateFilters(
  input: WatchChanges,
): Result<Partial<Omit<MailFilters, "folders">>, WatchError> {
  const filters: Partial<Omit<MailFilters, "folders">> = {};
  for (const key of ["from", "to", "subject"] as const) {
    const values = input[key];
    if (values === undefined) continue;
    if (
      values.length > WATCH_FILTER_VALUES_MAX ||
      values.some((value) => value.length > WATCH_FILTER_VALUE_MAX_LENGTH)
    )
      return invalid(
        `A filter has at most ${String(WATCH_FILTER_VALUES_MAX)} values of ${String(WATCH_FILTER_VALUE_MAX_LENGTH)} characters.`,
      );
    const checked: string[] = [];
    for (const value of values) {
      if (key === "subject") {
        const phrase = value.replaceAll(/\s+/gu, " ").trim();
        if (normalizePhrase(phrase) === "")
          return invalid("A subject filter cannot be empty.");
        checked.push(phrase);
        continue;
      }
      const sender = normalizeSender(value);
      if (sender.isErr()) return invalid(sender.error);
      checked.push(sender.value);
    }
    filters[key] = [...new Set(checked)];
  }
  return ok(filters);
}
