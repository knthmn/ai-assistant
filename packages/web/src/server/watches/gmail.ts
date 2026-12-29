import * as z from "zod";

import {
  ClientError,
  type ProviderRequest,
} from "@/server/connections/clients/contracts";
import { googleApi, segment } from "@/server/connections/clients/googleApi";
import type { MailSummary } from "@/server/database/watch.schema";
import { addresses, matchesMail } from "@/server/watches/mailFilters";
import {
  type ActiveWatch,
  PositionExpiredError,
  type WatchProvider,
  type WatchStep,
} from "@/server/watches/provider";

const EXCLUDED_LABELS = ["DRAFT", "SENT", "SPAM", "TRASH"];
const HEADER_MAX_LENGTH = 1000;
const PAGE_SIZE = 100;
export const INBOX = { id: "INBOX", name: "Inbox" };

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

function shorten(mail: MailSummary): MailSummary {
  const cut = (text: string) => {
    const line = text.replaceAll(/\s+/gu, " ").trim();
    return line.length > HEADER_MAX_LENGTH
      ? `${line.slice(0, HEADER_MAX_LENGTH)}…`
      : line;
  };
  return {
    ...mail,
    from: cut(mail.from),
    to: cut(mail.to),
    cc: cut(mail.cc),
    subject: cut(mail.subject),
    preview: cut(mail.preview),
  };
}

function appearances(history: z.output<typeof History>["history"]) {
  const found = new Map<
    string,
    {
      labels: Set<string>;
      removed: Set<string>;
      unknown: boolean;
      position: string;
    }
  >();
  for (const record of history) {
    const entry = (id: string) => {
      const current = found.get(id) ?? {
        labels: new Set<string>(),
        removed: new Set<string>(),
        unknown: false,
        position: record.id,
      };
      found.set(id, current);
      return current;
    };
    for (const { message } of record.messagesAdded) {
      const arrival = entry(message.id);
      if (message.labelIds === undefined) arrival.unknown = true;
      else for (const label of message.labelIds) arrival.labels.add(label);
    }
    for (const { message, labelIds } of record.labelsAdded)
      for (const label of labelIds) entry(message.id).labels.add(label);
    for (const { message, labelIds } of record.labelsRemoved)
      for (const label of labelIds) entry(message.id).removed.add(label);
  }
  return found;
}

async function appearancesOf(
  call: Api,
  history: z.output<typeof History>["history"],
  watches: readonly ActiveWatch[],
  final: boolean,
): Promise<WatchStep["appearances"]> {
  const seen: WatchStep["appearances"] = [];
  if (watches.length === 0) return seen;
  for (const [id, { labels, removed, unknown, position }] of appearances(
    history,
  )) {
    const appearedIn = (
      watch: ActiveWatch,
      current: readonly string[] = [],
    ) => {
      const label = watch.filters.folder.id;
      return (
        labels.has(label) ||
        (unknown && current.includes(label)) ||
        (removed.has(label) && (unknown || watch.pending(id)))
      );
    };
    if (!unknown && !watches.some((watch) => appearedIn(watch))) continue;
    const raw = await call(`messages/${segment(id)}`, Metadata, {
      query: { format: "metadata" },
    }).catch((error: unknown) => {
      if (error instanceof ClientError && error.status === 404) return null;
      throw error;
    });
    if (raw === null) continue;
    const excluded = EXCLUDED_LABELS.some(
      (label) => labels.has(label) || raw.labelIds.includes(label),
    );
    const mail = summary(raw);
    const senders = addresses(mail.from);
    for (const watch of watches) {
      if (
        BigInt(position) <= BigInt(watch.startPosition) ||
        raw.internalDate < watch.since.getTime()
      )
        continue;
      const pending = !appearedIn(watch, raw.labelIds);
      if (pending && (!unknown || final)) continue;
      seen.push({
        watchId: watch.id,
        key: id,
        pending,
        mail:
          !pending &&
          !excluded &&
          !senders.includes(watch.account.toLowerCase()) &&
          matchesMail(watch.filters, mail)
            ? shorten(mail)
            : null,
      });
    }
  }
  return seen;
}

export const gmailWatches: WatchProvider = {
  service: "mail",
  async position(request) {
    return (await api(request)("profile", Profile)).historyId;
  },
  async folder(request, name) {
    const wanted = name.trim().toLowerCase();
    if (wanted === INBOX.name.toLowerCase()) return INBOX;
    const { labels } = await api(request)("labels", Labels);
    const label =
      labels.find((item) => item.id === name.trim()) ??
      labels.find((item) => item.name.toLowerCase() === wanted);
    if (!label)
      throw new ClientError(
        `There is no label named "${name}". Use mail_search with labels to list them.`,
      );
    if (EXCLUDED_LABELS.includes(label.id))
      throw new ClientError(
        "Watches never match drafts, sent mail, spam or trash. Choose another label.",
      );
    return { id: label.id, name: label.name };
  },
  async *changes(request, position, watches) {
    const call = api(request);
    let active = watches;
    let missingFolder: string[] = [];
    if (watches.some((watch) => watch.filters.folder.id !== INBOX.id)) {
      const { labels } = await call("labels", Labels);
      const known = new Set([INBOX.id, ...labels.map((label) => label.id)]);
      active = watches.filter((watch) => known.has(watch.filters.folder.id));
      missingFolder = watches
        .filter((watch) => !known.has(watch.filters.folder.id))
        .map((watch) => watch.id);
    }
    let pageToken: string | undefined;
    do {
      const page: z.output<typeof History> = await call(
        `history?historyTypes=messageAdded&historyTypes=labelAdded&historyTypes=labelRemoved`,
        History,
        {
          query: { startHistoryId: position, maxResults: PAGE_SIZE, pageToken },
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
        yield {
          final,
          position: final ? page.historyId : (last ?? page.historyId),
          appearances: await appearancesOf(call, page.history, active, final),
          missingFolder,
        };
        missingFolder = [];
      }
    } while (pageToken !== undefined);
  },
  async register(request, topic) {
    await api(request)("watch", z.unknown(), {
      method: "POST",
      body: { topicName: topic },
    });
  },
  async unregister(request) {
    await api(request)("stop", z.unknown(), { method: "POST" });
  },
};
