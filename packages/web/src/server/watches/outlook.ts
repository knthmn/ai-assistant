import * as z from "zod";

import type { WatchFolder } from "@/definitions/watch.defn";
import {
  ClientError,
  type ProviderRequest,
} from "@/server/connections/clients/contracts";
import {
  graphRoot,
  outlookApi,
  segment,
} from "@/server/connections/clients/outlookApi";
import { outlookMailbox } from "@/server/connections/clients/outlookMail";
import type { MailSummary } from "@/server/database/watch.schema";

import { matchesMail, shorten } from "./mailFilters";
import {
  type ActiveWatch,
  PositionExpiredError,
  type WatchProvider,
  type WatchStep,
} from "./provider";

const Folder = z.object({ id: z.string().min(1), displayName: z.string() });
const Address = z.object({
  emailAddress: z.object({ address: z.string().nullish() }),
});
const Message = z.object({
  id: z.string().min(1),
  parentFolderId: z.string().optional(),
  receivedDateTime: z.string().nullish(),
  isDraft: z.boolean().optional(),
  from: Address.nullish(),
  sender: Address.nullish(),
  toRecipients: z.array(Address).nullish(),
  ccRecipients: z.array(Address).nullish(),
  subject: z.string().nullish(),
  bodyPreview: z.string().nullish(),
  "@removed": z.unknown().optional(),
});
const Page = z.object({
  value: z.array(Message),
  "@odata.nextLink": z.string().optional(),
  "@odata.deltaLink": z.string().optional(),
});
const Cursor = z.object({
  folder: z.string(),
  token: z.string(),
  more: z.boolean(),
  since: z.number().optional(),
  resetAt: z.number().optional(),
});
const messageFromMe = 0x20;
async function folders(
  request: ProviderRequest,
  names: string[],
): Promise<WatchFolder[]> {
  const call = outlookApi(request);
  const load = (key: string) =>
    call(`/mailFolders/${segment(key)}`, Folder, {
      query: { $select: "id,displayName" },
    });
  const inbox = names.some((name) => name.toLowerCase() === "inbox")
    ? await load("inbox")
    : undefined;
  if (inbox && names.every((name) => name.toLowerCase() === "inbox"))
    return [{ id: inbox.id, name: inbox.displayName }];
  const { labels = [] } = await outlookMailbox(request).search({
    labels: true,
  });
  const blocked = new Set<string>();
  for (const key of ["drafts", "sentitems", "outbox"])
    blocked.add((await load(key)).id);
  const junk = await load("junkemail");
  const trash = await load("deleteditems");
  return names.map((name): WatchFolder => {
    if (name.toLowerCase() === "inbox" && inbox)
      return { id: inbox.id, name: inbox.displayName };
    const specific = labels.find((item) => item.id === name);
    const choices = specific
      ? [specific]
      : labels.filter((item) => item.name.toLowerCase() === name.toLowerCase());
    const choice = choices[0];
    if (!choice || choices.length !== 1)
      throw new ClientError(
        `Cannot identify Outlook folder "${name}". Use mail_search with labels to get its folder:<id>.`,
      );
    const id = choice.id.slice("folder:".length);
    if (blocked.has(id))
      throw new ClientError(
        "Watches never match drafts, sent mail or the outbox. Choose another folder.",
      );
    return {
      id,
      name: choice.name,
      kind: id === junk.id ? "spam" : id === trash.id ? "trash" : undefined,
    };
  });
}

function recipients(items: z.output<typeof Address>[] | null | undefined) {
  return (items ?? [])
    .map((item) => item.emailAddress.address)
    .filter(Boolean)
    .join(", ");
}

const MessageFlags = z.object({
  singleValueExtendedProperties: z.tuple([
    z.object({ value: z.string().regex(/^\d{1,10}$/u) }),
  ]),
});

async function receivedMail(request: ProviderRequest, id: string) {
  try {
    const message = await outlookApi(request)(
      `/messages/${segment(id)}`,
      MessageFlags,
      {
        query: {
          $select: "id",
          $expand:
            "singleValueExtendedProperties($filter=id eq 'Integer 0x0E07')",
        },
      },
    );
    return (
      (Number(message.singleValueExtendedProperties[0].value) &
        messageFromMe) ===
      0
    );
  } catch (error) {
    if (error instanceof ClientError && error.status === 404) return false;
    throw error;
  }
}

async function appearances(
  request: ProviderRequest,
  messages: z.output<typeof Message>[],
  folderId: string,
  watches: readonly ActiveWatch[],
) {
  const items: WatchStep["appearances"] = [];
  const received = new Map<string, boolean>();
  for (const raw of messages) {
    if (
      raw["@removed"] !== undefined ||
      !raw.receivedDateTime ||
      (raw.parentFolderId && raw.parentFolderId !== folderId)
    )
      continue;
    const receivedAt = Date.parse(raw.receivedDateTime);
    if (!Number.isFinite(receivedAt))
      throw new ClientError("Invalid date from Outlook.");
    const sender = raw.sender?.emailAddress.address ?? "";
    const mail: MailSummary = {
      messageId: raw.id,
      receivedAt,
      from: raw.from?.emailAddress.address ?? sender,
      to: recipients(raw.toRecipients),
      cc: recipients(raw.ccRecipients),
      subject: raw.subject ?? "",
      preview: raw.bodyPreview ?? "",
    };
    for (const watch of watches) {
      if (receivedAt < watch.since.getTime() || !watch.readAt(receivedAt))
        continue;
      const folder = watch.filters.folders.find((item) => item.id === folderId);
      if (!folder) continue;
      const own = [mail.from, sender].some(
        (value) =>
          value !== "" && value.toLowerCase() === watch.account.toLowerCase(),
      );
      const match =
        raw.isDraft === false && !own && matchesMail(watch.filters, mail);
      if (match && !received.has(raw.id))
        received.set(raw.id, await receivedMail(request, raw.id));
      items.push({
        watchId: watch.id,
        key: raw.id,
        pending: false,
        mail: match && received.get(raw.id) ? shorten(mail, folder) : null,
      });
    }
  }
  return items;
}

function nextCursor(folder: string, page: z.output<typeof Page>) {
  const link = page["@odata.nextLink"] ?? page["@odata.deltaLink"];
  if (!link) throw new ClientError("Missing Outlook position.");
  const url = new URL(link);
  const more = page["@odata.nextLink"] !== undefined;
  const token = url.searchParams.get(more ? "$skiptoken" : "$deltatoken");
  if (url.origin !== new URL(graphRoot).origin || !token)
    throw new ClientError("Invalid Outlook position.");
  return { folder, more, token };
}

async function readPage(
  request: ProviderRequest,
  id: string,
  query: Record<string, string>,
) {
  const call = outlookApi(request);
  const path = `/mailFolders/${segment(id)}`;
  try {
    return await call(`${path}/messages/delta`, Page, {
      query,
      headers: { Prefer: "odata.maxpagesize=100" },
    });
  } catch (error) {
    if (!(error instanceof ClientError)) throw error;
    if (error.status === 410) throw new PositionExpiredError();
    if (error.status !== 404) throw error;
    try {
      await call(path, Folder, { query: { $select: "id,displayName" } });
    } catch (check) {
      if (check instanceof ClientError && check.status === 404) return null;
      throw check;
    }
    if (query["$deltatoken"] || query["$skiptoken"])
      throw new PositionExpiredError();
    throw error;
  }
}

export const outlookWatches: WatchProvider = {
  service: "mail",
  folders,
  position: () => Promise.resolve("[]"),
  async *changes(request, position, watches) {
    const groups = new Map<string, ActiveWatch[]>();
    for (const watch of watches)
      for (const folder of watch.filters.folders) {
        const group = groups.get(folder.id);
        if (group) group.push(watch);
        else groups.set(folder.id, [watch]);
      }
    const cursors = new Map(
      z
        .array(Cursor)
        .parse(JSON.parse(position))
        .filter((item) => groups.has(item.folder))
        .map((item) => [item.folder, item]),
    );
    let missedUntil: Date | undefined;
    const resets: z.output<typeof Cursor>[] = [];
    for (const [id, group] of groups) {
      let operation = "delta";
      try {
        const initial = cursors.get(id);
        const reset =
          initial?.resetAt ??
          (initial?.token === "" ? initial.since : undefined);
        const since = new Date(
          Math.max(
            reset ?? 0,
            Math.min(...group.map((watch) => watch.since.getTime())),
          ),
        );
        const visited = new Set<string>();
        for (;;) {
          const cursor = cursors.get(id);
          if (cursor && visited.has(cursor.token))
            throw new ClientError("Repeated Outlook position.");
          if (cursor) visited.add(cursor.token);
          operation = "delta";
          const page = await readPage(
            request,
            id,
            cursor?.token
              ? { [cursor.more ? "$skiptoken" : "$deltatoken"]: cursor.token }
              : {
                  changeType: "created",
                  $filter: `receivedDateTime ge ${since.toISOString()}`,
                  $select:
                    "id,receivedDateTime,parentFolderId,isDraft,from,sender,toRecipients,ccRecipients,subject,bodyPreview",
                },
          );
          const next = page ? nextCursor(id, page) : null;
          operation = "messageFlags";
          const items = page
            ? await appearances(
                request,
                page.value,
                id,
                group.map((watch) =>
                  reset === undefined || watch.since >= since
                    ? watch
                    : { ...watch, since },
                ),
              )
            : [];
          if (next) cursors.set(id, { ...next, resetAt: reset });
          else cursors.delete(id);
          yield {
            position: JSON.stringify([...cursors.values()]),
            final: !next?.more,
            appearances: items,
            missingFolders: page ? [] : [id],
          };
          if (!next?.more) break;
        }
      } catch (error) {
        if (error instanceof PositionExpiredError) {
          missedUntil = new Date();
          resets.push({
            folder: id,
            more: false,
            token: "",
            resetAt: missedUntil.getTime(),
          });
          continue;
        }
        yield { failed: group.map((watch) => watch.id), error, operation };
      }
    }
    if (missedUntil) {
      for (const reset of resets) cursors.set(reset.folder, reset);
      yield {
        position: JSON.stringify([...cursors.values()]),
        final: true,
        appearances: [],
        missingFolders: [],
        missedUntil,
      };
    }
  },
};
