import { join } from "node:path";

import { and, asc, desc, eq, inArray, isNull, lte } from "drizzle-orm";
import { v7 } from "uuid";

import type {
  LinkCardDto,
  LinkPreviewDto,
} from "@/definitions/linkPreview.defn";
import type { ChatEventDto } from "@/definitions/message.defn";
import type { Cradle } from "@/server/cradle";
import { logMessageChanges } from "@/server/database/changeLog";
import { linkPreviewTable } from "@/server/database/linkPreview.schema";
import { messageTable } from "@/server/database/message.schema";
import { messageLinkTable } from "@/server/database/messageLink.schema";
import {
  type FetchedPreview,
  fetchPreview,
} from "@/server/linkPreviews/fetchPreview";
import {
  normalizePreviewUrl,
  skipPreview,
} from "@/server/linkPreviews/skipRules";

export const LINK_PREVIEW_CONCURRENCY = 2;
export const LINK_PREVIEW_RETRY_AFTER_MS = 60 * 60 * 1000;
export const LINK_PREVIEW_EVENT_MESSAGES_MAX = 200;
const MAX_ATTEMPTS = 2;

declare global {
  var linkPreviewsInFlight: Map<string, Set<string>> | undefined;
}

function inFlightFor(databaseFile: string): Set<string> {
  globalThis.linkPreviewsInFlight ??= new Map();
  let ids = globalThis.linkPreviewsInFlight.get(databaseFile);
  if (ids === undefined) {
    ids = new Set();
    globalThis.linkPreviewsInFlight.set(databaseFile, ids);
  }
  return ids;
}

const previewColumns = {
  id: linkPreviewTable.id,
  status: linkPreviewTable.status,
  title: linkPreviewTable.title,
  description: linkPreviewTable.description,
  siteName: linkPreviewTable.siteName,
  imageWidth: linkPreviewTable.imageWidth,
  imageHeight: linkPreviewTable.imageHeight,
};

type PreviewRow = {
  id: string;
  title: string;
  description: string;
  siteName: string;
  imageWidth: number | null;
  imageHeight: number | null;
};

function toDto(row: PreviewRow): LinkPreviewDto {
  return {
    id: row.id,
    title: row.title,
    description: row.description,
    siteName: row.siteName,
    image:
      row.imageWidth === null || row.imageHeight === null
        ? null
        : { width: row.imageWidth, height: row.imageHeight },
  };
}

function messagesWithPreview(
  db: Pick<Cradle["database"], "select">,
  previewId: string,
) {
  return db
    .select({ messageId: messageLinkTable.messageId })
    .from(messageLinkTable)
    .where(eq(messageLinkTable.previewId, previewId));
}

export type LinkPreviewEvent = Extract<ChatEventDto, { type: "linkPreview" }>;

export class LinkPreviewService {
  #queue: string[] = [];
  #queued = new Set<string>();
  #active = new Map<string, Promise<void>>();
  #started = false;
  #stopped = false;
  #abort = new AbortController();

  constructor(private deps: Cradle) {}

  public imagePath(id: string): string {
    return join(this.deps.paths.linkPreviews, `${id}.webp`);
  }

  public start(): void {
    if (this.#started || this.#stopped) return;
    if (!this.deps.config.linkPreviews.enabled) return;
    this.#started = true;
    const pending = this.deps.database
      .select({ id: linkPreviewTable.id })
      .from(linkPreviewTable)
      .where(eq(linkPreviewTable.status, "pending"))
      .orderBy(asc(linkPreviewTable.id))
      .all();
    for (const row of pending) this.#enqueue(row.id);
    this.#pump();
  }

  public async stop(): Promise<void> {
    this.#stopped = true;
    this.#abort.abort();
    this.#queue = [];
    this.#queued.clear();
    await Promise.allSettled(this.#active.values());
  }

  public async idle(): Promise<void> {
    while (this.#active.size > 0) {
      await Promise.allSettled(this.#active.values());
    }
  }

  public attach(messageIds: readonly string[]): void {
    if (messageIds.length === 0) return;
    const ids = [...messageIds];
    const queued = this.deps.database.transaction((tx) => {
      const added: string[] = [];
      const links = tx
        .select({
          id: messageLinkTable.id,
          messageId: messageLinkTable.messageId,
          url: messageLinkTable.url,
        })
        .from(messageLinkTable)
        .where(
          and(
            inArray(messageLinkTable.messageId, ids),
            isNull(messageLinkTable.previewId),
          ),
        )
        .all();
      const byUrl = new Map<string, string>();
      const linked = new Set<string>();
      for (const link of links) {
        const url = normalizePreviewUrl(link.url);
        if (url === undefined) continue;
        let previewId = byUrl.get(url);
        if (previewId === undefined) {
          previewId = tx
            .select({ id: linkPreviewTable.id })
            .from(linkPreviewTable)
            .where(eq(linkPreviewTable.url, url))
            .get()?.id;
        }
        if (previewId === undefined) {
          previewId = v7();
          const skipped = skipPreview(new URL(url), this.deps.appOrigin);
          tx.insert(linkPreviewTable)
            .values({
              id: previewId,
              url,
              status: skipped ? "none" : "pending",
              title: "",
              description: "",
              siteName: "",
              attempts: 0,
            })
            .run();
          if (!skipped) added.push(previewId);
        }
        byUrl.set(url, previewId);
        tx.update(messageLinkTable)
          .set({ previewId })
          .where(eq(messageLinkTable.id, link.id))
          .run();
        linked.add(link.messageId);
      }
      if (linked.size > 0) logMessageChanges(tx, [...linked]);
      const retries = tx
        .selectDistinct({ id: linkPreviewTable.id })
        .from(linkPreviewTable)
        .innerJoin(
          messageLinkTable,
          eq(messageLinkTable.previewId, linkPreviewTable.id),
        )
        .where(
          and(
            inArray(messageLinkTable.messageId, ids),
            eq(linkPreviewTable.status, "failed"),
            eq(linkPreviewTable.attempts, MAX_ATTEMPTS - 1),
            lte(
              linkPreviewTable.fetchedAt,
              new Date(Date.now() - LINK_PREVIEW_RETRY_AFTER_MS),
            ),
          ),
        )
        .all();
      for (const retry of retries) {
        tx.update(linkPreviewTable)
          .set({ status: "pending" })
          .where(eq(linkPreviewTable.id, retry.id))
          .run();
        logMessageChanges(tx, messagesWithPreview(tx, retry.id));
        added.push(retry.id);
      }
      return added;
    });
    for (const id of queued) this.#enqueue(id);
    this.#pump();
  }

  public cards(messageIds: readonly string[]): Map<string, LinkCardDto | null> {
    const cards = new Map<string, LinkCardDto | null>();
    if (messageIds.length === 0) return cards;
    const rows = this.deps.database
      .select({
        messageId: messageLinkTable.messageId,
        url: messageLinkTable.url,
        domain: messageLinkTable.domain,
        ...previewColumns,
      })
      .from(messageLinkTable)
      .innerJoin(
        linkPreviewTable,
        eq(linkPreviewTable.id, messageLinkTable.previewId),
      )
      .where(inArray(messageLinkTable.messageId, [...messageIds]))
      .orderBy(asc(messageLinkTable.messageId), asc(messageLinkTable.position))
      .all();
    for (const row of rows) {
      if (cards.has(row.messageId)) continue;
      if (row.status === "pending") {
        cards.set(row.messageId, null);
      } else if (row.status === "ready") {
        cards.set(row.messageId, {
          url: row.url,
          domain: row.domain,
          preview: toDto(row),
        });
      }
    }
    return cards;
  }

  public forLinks(
    linkIds: readonly string[],
  ): Map<string, { previewId: string | null; preview: LinkPreviewDto | null }> {
    const result = new Map<
      string,
      { previewId: string | null; preview: LinkPreviewDto | null }
    >();
    if (linkIds.length === 0) return result;
    const rows = this.deps.database
      .select({
        linkId: messageLinkTable.id,
        previewId: messageLinkTable.previewId,
        ...previewColumns,
      })
      .from(messageLinkTable)
      .leftJoin(
        linkPreviewTable,
        eq(linkPreviewTable.id, messageLinkTable.previewId),
      )
      .where(inArray(messageLinkTable.id, [...linkIds]))
      .all();
    for (const row of rows) {
      result.set(row.linkId, {
        previewId: row.previewId,
        preview:
          row.status === "ready" && row.id !== null
            ? toDto({
                id: row.id,
                title: row.title ?? "",
                description: row.description ?? "",
                siteName: row.siteName ?? "",
                imageWidth: row.imageWidth,
                imageHeight: row.imageHeight,
              })
            : null,
      });
    }
    return result;
  }

  public findImage(id: string): string | undefined {
    const row = this.deps.database
      .select({
        status: linkPreviewTable.status,
        imageWidth: linkPreviewTable.imageWidth,
      })
      .from(linkPreviewTable)
      .where(eq(linkPreviewTable.id, id))
      .get();
    return row?.status === "ready" && row.imageWidth !== null
      ? this.imagePath(id)
      : undefined;
  }

  public events(id: string): LinkPreviewEvent[] {
    const messages = this.deps.database
      .selectDistinct({ id: messageTable.id, threadId: messageTable.threadId })
      .from(messageLinkTable)
      .innerJoin(messageTable, eq(messageTable.id, messageLinkTable.messageId))
      .where(eq(messageLinkTable.previewId, id))
      .orderBy(desc(messageTable.id))
      .limit(LINK_PREVIEW_EVENT_MESSAGES_MAX)
      .all();
    const cards = this.cards(messages.map((message) => message.id));
    const events = new Map<string, LinkPreviewEvent>();
    for (const message of messages) {
      const card = cards.get(message.id);
      if (card === undefined || card === null) continue;
      let event = events.get(card.preview.id);
      if (event === undefined) {
        event = { type: "linkPreview", preview: card.preview, messages: [] };
        events.set(card.preview.id, event);
      }
      event.messages.push({
        id: message.id,
        threadId: message.threadId,
        linkCard: card,
      });
    }
    return [...events.values()];
  }

  #enqueue(id: string): void {
    if (
      !this.deps.config.linkPreviews.enabled ||
      this.#stopped ||
      this.#queued.has(id) ||
      this.#active.has(id)
    ) {
      return;
    }
    this.#queued.add(id);
    this.#queue.push(id);
  }

  #pump(): void {
    if (!this.#started || this.#stopped) return;
    while (this.#active.size < LINK_PREVIEW_CONCURRENCY) {
      const id = this.#queue.shift();
      if (id === undefined) return;
      this.#queued.delete(id);
      const run = this.#fetch(id)
        .catch((error: unknown) => {
          this.deps.logger.error(
            { err: error, previewId: id },
            "Could not store a link preview",
          );
        })
        .finally(() => {
          this.#active.delete(id);
          this.#pump();
        });
      this.#active.set(id, run);
    }
  }

  async #fetch(id: string): Promise<void> {
    const inFlight = inFlightFor(this.deps.paths.appDatabaseFile);
    if (inFlight.has(id)) return;
    inFlight.add(id);
    try {
      await this.#fetchOnce(id);
    } finally {
      inFlight.delete(id);
    }
  }

  async #fetchOnce(id: string): Promise<void> {
    const { database, logger } = this.deps;
    const row = database
      .select({
        url: linkPreviewTable.url,
        status: linkPreviewTable.status,
        attempts: linkPreviewTable.attempts,
      })
      .from(linkPreviewTable)
      .where(eq(linkPreviewTable.id, id))
      .get();
    if (row?.status !== "pending") return;
    const signal = this.#abort.signal;
    let result: FetchedPreview;
    try {
      result = await fetchPreview({
        http: this.deps.linkPreviewHttp,
        url: row.url,
        appOrigin: this.deps.appOrigin,
        imagePath: this.imagePath(id),
        signal,
        onImageError: (error) => {
          logger.debug(
            { err: error, previewId: id },
            "Could not load the image of a link preview",
          );
        },
      });
    } catch (error) {
      if (signal.aborted) return;
      result = { status: "failed", error };
    }
    const attempts = row.attempts + 1;
    const fetchedAt = new Date();
    if (result.status === "failed") {
      logger.debug(
        { err: result.error, previewId: id, attempts },
        "Could not fetch a link preview",
      );
    }
    const fetched =
      result.status === "failed"
        ? { status: result.status }
        : {
            status: result.status,
            title: result.title,
            description: result.description,
            siteName: result.siteName,
            imageWidth: result.image?.width ?? null,
            imageHeight: result.image?.height ?? null,
          };
    database.transaction((tx) => {
      tx.update(linkPreviewTable)
        .set({ ...fetched, attempts, fetchedAt })
        .where(eq(linkPreviewTable.id, id))
        .run();
      logMessageChanges(tx, messagesWithPreview(tx, id));
    });
    for (const event of this.events(id)) {
      this.deps.chatEvents.publish("chat", event);
    }
  }
}
