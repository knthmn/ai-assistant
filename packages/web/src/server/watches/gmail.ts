import * as z from "zod";

import type { WatchFolder } from "@/definitions/watch.defn";
import {
  ClientError,
  type ProviderRequest,
} from "@/server/connections/clients/contracts";
import { googleApi, segment } from "@/server/connections/clients/googleApi";
import type { MailSummary } from "@/server/database/watch.schema";
import { addresses, matchesMail, shorten } from "@/server/watches/mailFilters";
import {
  type ActiveWatch,
  PositionExpiredError,
  type WatchProvider,
  type WatchStep,
} from "@/server/watches/provider";

const EXCLUDED_LABELS = ["DRAFT", "SENT", "OUTBOX"];
const SPECIAL_LABELS = ["SPAM", "TRASH"];
const PAGE_SIZE = 100;
const INBOX = { id: "INBOX", name: "Inbox" };
const SPAM_DESTINATIONS = [INBOX.id, "TRASH"];

const historyId = z.string().regex(/^\d+$/u);
const Profile = z.object({ historyId });
const Labels = z.object({
  labels: z
    .array(
      z.object({
        id: z.string(),
        name: z.string(),
        type: z.string().optional(),
      }),
    )
    .default([]),
});
const change = z.object({
  message: z.object({
    id: z.string(),
    labelIds: z.array(z.string()).optional(),
  }),
});
const History = z.object({
  historyId,
  nextPageToken: z.string().optional(),
  history: z
    .array(
      z.object({
        id: historyId,
        messagesAdded: z.array(change).default([]),
        labelsRemoved: z
          .array(change.extend({ labelIds: z.array(z.string()).default([]) }))
          .default([]),
        labelsAdded: z
          .array(change.extend({ labelIds: z.array(z.string()).default([]) }))
          .default([]),
      }),
    )
    .default([]),
});
const Metadata = z.object({
  historyId,
  id: z.string(),
  internalDate: z.coerce.number(),
  snippet: z.string().default(""),
  labelIds: z.array(z.string()).default([]),
  payload: z
    .object({
      headers: z
        .array(z.object({ name: z.string(), value: z.string() }))
        .default([]),
    })
    .default({ headers: [] }),
});

const api = (request: ProviderRequest) =>
  googleApi(request, "https://gmail.googleapis.com/gmail/v1/users/me/");
type Api = ReturnType<typeof api>;

function summary(raw: z.output<typeof Metadata>): MailSummary {
  const header = (name: string) =>
    raw.payload.headers
      .filter((h) => h.name.toLowerCase() === name)
      .map((h) => h.value)
      .join(", ");
  return {
    messageId: raw.id,
    from: header("from"),
    to: header("to"),
    cc: header("cc"),
    subject: header("subject"),
    receivedAt: raw.internalDate,
    preview: raw.snippet,
  };
}

const observation = z.object({
  id: z.string(),
  position: historyId,
  arrival: z.boolean(),
  through: historyId.optional(),
  labels: z.array(z.string()),
  removed: z.array(z.string()),
  present: z.array(z.string()).optional(),
});
type Observation = z.output<typeof observation>;
const Checkpoint = z.object({
  start: historyId,
  deferred: z.array(observation),
});

function observations(record: z.output<typeof History>["history"][number]) {
  const found = new Map<string, Observation>();
  const entry = (message: z.output<typeof change>["message"]) => {
    const item: Observation = found.get(message.id) ?? {
      id: message.id,
      position: record.id,
      arrival: false,
      labels: [],
      removed: [],
    };
    if (message.labelIds) item.present = message.labelIds;
    found.set(message.id, item);
    return item;
  };
  for (const { message } of record.messagesAdded) entry(message).arrival = true;
  for (const { message, labelIds } of record.labelsAdded)
    entry(message).labels.push(...labelIds);
  for (const { message, labelIds } of record.labelsRemoved)
    entry(message).removed.push(...labelIds);
  return [...found.values()];
}

function reconcile(items: Observation[], current: string[]) {
  let labels = new Set(current);
  for (const item of items.toReversed()) {
    if (item.present) labels = new Set(item.present);
    for (const added of item.labels) labels.add(added);
    for (const removed of item.removed) {
      if (item.arrival) labels.add(removed);
      else labels.delete(removed);
    }
    item.present = [...labels];
    for (const added of item.labels) labels.delete(added);
    for (const removed of item.removed) labels.add(removed);
  }
}

async function appearancesOf(
  call: Api,
  items: Observation[],
  watches: readonly ActiveWatch[],
  boundary: string,
) {
  const seen: (WatchStep["appearances"][number] & { position: string })[] = [];
  const deferred: Observation[] = [];
  let unresolved: bigint | undefined;
  const watched = new Set(
    watches.flatMap((watch) =>
      watch.filters.folders.map((folder) => folder.id),
    ),
  );
  if (!watched.size) return { seen, deferred };
  for (const [key, events] of Map.groupBy(items, (item) => item.id)) {
    const first = events[0];
    if (unresolved !== undefined) {
      deferred.push(...events);
      continue;
    }
    if (first?.through && BigInt(first.through) > BigInt(boundary)) {
      unresolved = BigInt(first.position);
      deferred.push(...events);
      continue;
    }
    const outgoing = events.some((item) =>
      EXCLUDED_LABELS.some(
        (label) =>
          item.present?.includes(label) ||
          item.labels.includes(label) ||
          item.removed.includes(label),
      ),
    );
    const relevant = events.some(
      (item) =>
        (item.arrival &&
          (!item.present ||
            item.present.some((label) => watched.has(label)) ||
            item.removed.some((label) => watched.has(label)))) ||
        item.labels.some((label) => watched.has(label)) ||
        (item.removed.includes("SPAM") &&
          SPAM_DESTINATIONS.some((label) => watched.has(label))) ||
        (item.removed.some((label) => watched.has(label)) &&
          watches.some((watch) => watch.pending(key))),
    );
    if (!relevant && !outgoing) continue;
    const raw = await call(`messages/${segment(key)}`, Metadata, {
      query: { format: "metadata" },
    }).catch((error: unknown) => {
      if (error instanceof ClientError && error.status === 404) return null;
      throw error;
    });
    if (!raw) continue;
    if (
      first &&
      BigInt(raw.historyId) > BigInt(boundary) &&
      (outgoing || events.some((item) => !item.present))
    ) {
      first.through = raw.historyId;
      unresolved = BigInt(first.position);
      deferred.push(...events);
      continue;
    }
    const stripped = events.find((item) =>
      item.removed.some((label) => EXCLUDED_LABELS.includes(label)),
    );
    if (!relevant && !stripped) continue;
    reconcile(events, raw.labelIds);
    const mail = summary(raw);
    const senders = addresses(mail.from);
    for (const watch of watches) {
      if (
        raw.internalDate < watch.since.getTime() ||
        !watch.readAt(raw.internalDate)
      )
        continue;
      if (stripped && BigInt(stripped.position) > BigInt(watch.startPosition)) {
        seen.push({
          position: stripped.position,
          watchId: watch.id,
          key,
          pending: false,
          mail: null,
        });
        continue;
      }
      const { folders } = watch.filters;
      for (const event of events) {
        if (BigInt(event.position) <= BigInt(watch.startPosition)) continue;
        const present = new Set(event.present);
        const added = event.arrival ? present : new Set(event.labels);
        if (!event.arrival && event.removed.includes("SPAM"))
          for (const label of SPAM_DESTINATIONS)
            if (present.has(label)) added.add(label);
        if (event.removed.length && watch.pending(key))
          for (const label of event.removed) {
            present.add(label);
            added.add(label);
          }
        const appeared = folders.find((folder) => added.has(folder.id));
        if (!appeared) continue;
        const required = SPECIAL_LABELS.filter((label) =>
          present.has(label),
        ).map((label) => folders.find((folder) => folder.id === label));
        if (required.includes(undefined)) continue;
        const folder = required[0] ?? appeared;
        const excluded =
          outgoing ||
          EXCLUDED_LABELS.some(
            (label) => present.has(label) || raw.labelIds.includes(label),
          );
        seen.push({
          position: event.position,
          watchId: watch.id,
          key,
          pending: false,
          mail:
            !excluded &&
            !senders.includes(watch.account.toLowerCase()) &&
            matchesMail(watch.filters, mail)
              ? shorten(mail, folder)
              : null,
        });
        break;
      }
    }
  }
  seen.sort((a, b) => Number(BigInt(a.position) - BigInt(b.position)));
  if (unresolved !== undefined) {
    const cutoff = unresolved;
    const later = seen.findIndex((item) => BigInt(item.position) >= cutoff);
    if (later >= 0) {
      const keys = new Set(seen.splice(later).map((item) => item.key));
      deferred.unshift(...items.filter((item) => keys.has(item.id)));
    }
  }
  return { seen, deferred };
}

export const gmailWatches: WatchProvider = {
  service: "mail",
  async position(request) {
    return (await api(request)("profile", Profile)).historyId;
  },
  async folders(request, names) {
    if (names.every((name) => name.toLowerCase() === "inbox")) return [INBOX];
    const { labels } = await api(request)("labels", Labels);
    return names.map((name): WatchFolder => {
      const wanted = name.toLowerCase();
      if (wanted === "inbox") return INBOX;
      const exact = labels.find((item) => item.id === name);
      const matches = exact
        ? [exact]
        : labels.filter((item) => item.name.toLowerCase() === wanted);
      const label = matches[0];
      if (!label || matches.length !== 1)
        throw new ClientError(
          `There is no label uniquely named "${name}". Use mail_search with labels to get its ID.`,
        );
      if (EXCLUDED_LABELS.includes(label.id))
        throw new ClientError(
          "Watches never match drafts, sent mail or the outbox. Choose another label.",
        );
      if (label.id === "SPAM")
        return { id: label.id, name: "Spam", kind: "spam" };
      if (label.id === "TRASH")
        return { id: label.id, name: "Trash", kind: "trash" };
      return { id: label.id, name: label.name };
    });
  },
  async *changes(request, position, watches) {
    const call = api(request);
    let active = watches;
    let missingFolders: string[] = [];
    const ids = new Set(
      watches.flatMap((watch) =>
        watch.filters.folders.map((folder) => folder.id),
      ),
    );
    ids.delete(INBOX.id);
    if (ids.size) {
      const { labels } = await call("labels", Labels);
      for (const label of labels) ids.delete(label.id);
      missingFolders = [...ids];
      active = watches.flatMap((watch) => {
        const folders = watch.filters.folders.filter(
          (folder) => !ids.has(folder.id),
        );
        return folders.length
          ? [{ ...watch, filters: { ...watch.filters, folders } }]
          : [];
      });
    }
    const checkpoint = position.startsWith("{")
      ? Checkpoint.parse(JSON.parse(position))
      : { start: position, deferred: [] };
    let pending = checkpoint.deferred;
    let pageToken: string | undefined;
    do {
      const page: z.output<typeof History> = await call(
        `history?historyTypes=messageAdded&historyTypes=labelAdded&historyTypes=labelRemoved`,
        History,
        {
          query: {
            startHistoryId: checkpoint.start,
            maxResults: PAGE_SIZE,
            pageToken,
          },
        },
      ).catch((error: unknown) => {
        if (error instanceof ClientError && error.status === 404)
          throw new PositionExpiredError();
        throw error;
      });
      pageToken = page.nextPageToken;
      const final = pageToken === undefined;
      const last = page.history.at(-1)?.id;
      if (final || last !== undefined) {
        const start = final ? page.historyId : (last ?? page.historyId);
        const { seen, deferred } = await appearancesOf(
          call,
          [...pending, ...page.history.flatMap(observations)],
          active,
          start,
        );
        pending = deferred;
        yield {
          final,
          position: deferred.length
            ? JSON.stringify({ start, deferred })
            : start,
          appearances: seen,
          missingFolders,
        };
        missingFolders = [];
      }
    } while (pageToken !== undefined);
  },
};

export const gmailPush = {
  async register(request: ProviderRequest, topic: string) {
    await api(request)("watch", z.unknown(), {
      method: "POST",
      body: { topicName: topic },
    });
  },
  async unregister(request: ProviderRequest) {
    await api(request)("stop", z.unknown(), { method: "POST" });
  },
};
