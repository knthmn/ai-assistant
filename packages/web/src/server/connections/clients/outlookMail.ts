import * as z from "zod";

import {
  ClientError,
  type CreateClient,
  type MailClient,
  type ProviderRequest,
  type Message,
} from "./contracts";
import {
  immutableId,
  nextQuery,
  outlookApi,
  outlookThrottle,
  pageQuery,
  segment,
} from "./outlookApi";
import {
  attachment,
  attachmentFields,
  describeAttachment,
  downloadAttachment,
} from "./outlookMailAttachments";
import { outlookMailCompose } from "./outlookMailCompose";

const id = z.object({ id: z.string().min(1) });
const folder = id.extend({
  displayName: z.string(),
  childFolderCount: z.int().nonnegative(),
});
const mailAddress = z.object({
  emailAddress: z.object({
    address: z.string().nullish(),
    name: z.string().nullish(),
  }),
});
const summary = id.extend({
  conversationId: z.string().nullish(),
  parentFolderId: z.string(),
  categories: z.array(z.string()),
  isRead: z.boolean(),
  isDraft: z.boolean(),
  from: mailAddress.nullish(),
  toRecipients: z.array(mailAddress).nullish(),
  subject: z.string().nullish(),
  receivedDateTime: z.string().nullish(),
  sentDateTime: z.string().nullish(),
  bodyPreview: z.string().nullish(),
});
const full = summary.extend({
  body: z.object({ content: z.string() }).nullish(),
  webLink: z.string().nullish(),
  attachments: z.array(attachment).default([]),
  "attachments@odata.nextLink": z.string().optional(),
});
const fields = Object.keys(summary.shape).join(",");
const searchHit = summary.extend({
  internetMessageId: z.string().nullish(),
  changeKey: z.string().nullish(),
});
const lookup = searchHit.pick({
  id: true,
  parentFolderId: true,
  internetMessageId: true,
  changeKey: true,
});
const batchSize = 20;
const messageBatch = z.object({
  responses: z.array(
    z.object({
      id: z.string(),
      status: z.int(),
      headers: z.record(z.string(), z.string()).optional(),
      body: z.unknown().optional(),
    }),
  ),
});
const folderHelp =
  "Use folder:<id> alone to list a folder without text filtering.";
const searchNote =
  "Outlook text search can miss Junk Email and Deleted Items. Check folder:junkemail and folder:deleteditems separately, without search terms.";
const fullQuery = {
  $select: `${fields},body,webLink`,
  $expand: `attachments($select=${attachmentFields})`,
};
const headers = { Prefer: 'outlook.body-content-type="text"' };
function page<T>(schema: z.ZodType<T>) {
  return z.object({
    value: z.array(schema),
    "@odata.nextLink": z.string().optional(),
  });
}

const candidates = page(lookup);
function folderLookup(hit: z.output<typeof searchHit>, index: number) {
  if (!hit.internetMessageId || !hit.changeKey) return [];
  const query = new URLSearchParams({
    $select: Object.keys(lookup.shape).join(","),
    $filter: `internetMessageId eq '${hit.internetMessageId.replaceAll("'", "''")}'`,
    $top: "2",
  });
  return [
    {
      id: String(index),
      method: "GET",
      url: `/me/mailFolders/${segment(hit.parentFolderId)}/messages?${query.toString().replaceAll("+", "%20")}`,
      headers: { Prefer: immutableId },
    },
  ];
}

function resolveHit(hit: z.output<typeof searchHit>, body: unknown): Message {
  const matches = candidates.safeParse(body).data;
  const candidate = matches?.value[0];
  if (
    candidate &&
    hit.internetMessageId &&
    hit.changeKey &&
    matches.value.length === 1 &&
    !matches["@odata.nextLink"] &&
    candidate.parentFolderId === hit.parentFolderId &&
    candidate.internetMessageId === hit.internetMessageId &&
    candidate.changeKey === hit.changeKey &&
    candidate.id !== hit.id
  ) {
    return describe({ ...hit, id: candidate.id });
  }
  return { ...describe(hit), idMayChangeOnMove: true };
}

function display({
  emailAddress: { name, address },
}: z.output<typeof mailAddress>) {
  return name && address && name !== address
    ? `${name} <${address}>`
    : address || name || "";
}

function describe(raw: z.output<typeof summary>): Message {
  return {
    id: raw.id,
    threadId: raw.conversationId ?? raw.id,
    from: raw.from ? display(raw.from) : "",
    to: raw.toRecipients?.map(display).join(", ") ?? "",
    subject: raw.subject ?? "",
    date: raw.receivedDateTime ?? raw.sentDateTime ?? "",
    snippet: raw.bodyPreview ?? "",
    labels: [
      `folder:${raw.parentFolderId}`,
      ...raw.categories.map((name) => `category:${name}`),
      ...(raw.isRead ? [] : ["UNREAD"]),
      ...(raw.isDraft ? ["DRAFT"] : []),
    ],
  };
}

function changes(add: string[], remove: string[]) {
  if (!add.length && !remove.length)
    throw new ClientError("Supply labels to add or remove.");
  if (add.some((label) => remove.includes(label)))
    throw new ClientError("Add or remove each label, not both.");
  let destination: string | undefined;
  let isRead: boolean | undefined;
  const categories = new Map<string, boolean>();
  for (const [labels, adding] of [
    [add, true],
    [remove, false],
  ] as const) {
    for (const label of labels) {
      if (label === "UNREAD") {
        isRead = !adding;
      } else if (label.startsWith("category:") && label.slice(9).trim()) {
        categories.set(label.slice(9), adding);
      } else if (
        label === "INBOX" ||
        (adding && label.startsWith("folder:") && label.slice(7).trim())
      ) {
        if (destination)
          throw new ClientError(
            "Choose one destination folder. Removing INBOX moves to Archive.",
          );
        destination =
          label === "INBOX" ? (adding ? "inbox" : "archive") : label.slice(7);
      } else {
        throw new ClientError(
          "Add folder:<id> to move, or add or remove category:<name>, INBOX or UNREAD.",
        );
      }
    }
  }
  return { destination, isRead, categories };
}

export const createOutlookMail: CreateClient<MailClient> = (request) =>
  outlookMailbox(request);

export const outlookMailbox = (request: ProviderRequest): MailClient => {
  const call = outlookApi(request);

  async function collect<T>(
    path: string,
    schema: z.ZodType<T>,
    query: Record<string, string>,
    token?: string,
  ) {
    const items: T[] = [];
    const seen = new Set<string>();
    do {
      if (seen.size >= 100 || seen.has(token ?? ""))
        throw new ClientError(
          "Too many pages from Outlook. Narrow the request.",
        );
      seen.add(token ?? "");
      const result = await call(path, page(schema), {
        query: { ...query, ...pageQuery(token) },
        headers,
      });
      items.push(...result.value);
      token = nextQuery(result["@odata.nextLink"], path);
    } while (token);
    return items;
  }

  async function searchMessages(query: string, limit: number, token?: string) {
    const result = await call("/messages", page(searchHit), {
      query: {
        $select: Object.keys(searchHit.shape).join(","),
        $top: limit,
        $search: JSON.stringify(query),
        ...pageQuery(token),
      },
    });
    const messages: Message[] = [];
    for (let offset = 0; offset < result.value.length; offset += batchSize) {
      const hits = result.value.slice(offset, offset + batchSize);
      const requests = hits.flatMap(folderLookup);
      const { responses } = requests.length
        ? await call("/$batch", messageBatch, {
            method: "POST",
            body: { requests },
          })
        : { responses: [] };
      const limited = responses.filter((response) => response.status === 429);
      if (limited.length)
        throw outlookThrottle(
          limited.map(({ headers }) => new Headers(headers).get("retry-after")),
        );
      const byId = new Map(
        responses.map((response) => [response.id, response]),
      );
      for (const [index, hit] of hits.entries()) {
        const response = byId.get(String(index));
        messages.push(
          resolveHit(hit, response?.status === 200 ? response.body : undefined),
        );
      }
    }
    const note = messages.some((message) => message.idMayChangeOnMove)
      ? `${searchNote} IDs marked idMayChangeOnMove may stop working after a move. After moving a message with mail_organize, use the ID it returns.`
      : searchNote;
    const next = nextQuery(result["@odata.nextLink"], "/messages");
    return { note, messages, ...(next ? { next } : {}) };
  }

  async function folders() {
    const labels: { name: string; id: string }[] = [];
    const queue = [{ path: "/mailFolders", prefix: "" }];
    const seen = new Set<string>();
    for (const { path, prefix } of queue) {
      if (queue.length > 500)
        throw new ClientError("Too many nested folders to list.");
      for (const child of await collect(path, folder, {
        $select: "id,displayName,childFolderCount",
        $top: "100",
      })) {
        if (seen.has(child.id)) continue;
        seen.add(child.id);
        const name = prefix + child.displayName;
        labels.push({ name, id: `folder:${child.id}` });
        if (child.childFolderCount)
          queue.push({
            path: `/mailFolders/${segment(child.id)}/childFolders`,
            prefix: `${name}/`,
          });
      }
    }
    return labels;
  }

  async function details(raw: z.output<typeof full>): Promise<Message> {
    const path = `/messages/${segment(raw.id)}/attachments`;
    const next = nextQuery(raw["attachments@odata.nextLink"], path);
    const all = next
      ? [
          ...raw.attachments,
          ...(await collect(
            path,
            attachment,
            { $select: attachmentFields },
            next,
          )),
        ]
      : raw.attachments;
    return {
      ...describe(raw),
      text: raw.body?.content ?? "",
      attachments: all.map((file) => describeAttachment(file, raw.webLink)),
    };
  }

  return {
    ...outlookMailCompose(request),
    async search({ query, pageToken, limit = 10, labels }) {
      if (labels) return { labels: await folders() };
      const text = query?.trim();
      let path = "/messages";
      if (text) {
        const outsideQuotes = text.replaceAll(/"[^"]*"/gu, '""');
        if (!/(?:^|\s)folder:/iu.test(outsideQuotes))
          return searchMessages(text, limit, pageToken);
        const folderId = /^folder:(\S+)$/iu.exec(text)?.[1];
        if (!folderId) throw new ClientError(folderHelp);
        path = `/mailFolders/${segment(folderId)}/messages`;
      }
      const result = await call(path, page(summary), {
        query: {
          $select: fields,
          $top: limit,
          $orderby: "receivedDateTime desc",
          ...pageQuery(pageToken),
        },
      });
      const next = nextQuery(result["@odata.nextLink"], path);
      return {
        messages: result.value.map(describe),
        ...(text ? { note: "Folder listing, not filtered by text." } : {}),
        ...(next ? { next } : {}),
      };
    },
    async read({ messageId, thread }) {
      const path = `/messages/${segment(messageId)}`;
      if (!thread)
        return [
          await details(await call(path, full, { query: fullQuery, headers })),
        ];
      const { conversationId } = await call(
        path,
        z.object({ conversationId: z.string().min(1) }),
        { query: { $select: "conversationId" } },
      );
      const rows = await collect("/messages", full, {
        ...fullQuery,
        $filter: `conversationId eq '${conversationId.replaceAll("'", "''")}'`,
      });
      const messages: Message[] = [];
      for (const row of rows) messages.push(await details(row));
      return messages.sort((a, b) => Date.parse(a.date) - Date.parse(b.date));
    },
    download({ messageId, attachmentId }) {
      return downloadAttachment(request, messageId, attachmentId);
    },
    async organize({ messageId, add = [], remove = [] }) {
      const { destination, isRead, categories } = changes(add, remove);
      const path = `/messages/${segment(messageId)}`;
      const patch: { isRead?: boolean; categories?: string[] } = {};
      if (isRead !== undefined) patch.isRead = isRead;
      let etag: string | undefined;
      if (categories.size) {
        const current = await call(
          path,
          z.object({
            categories: z.array(z.string()),
            "@odata.etag": z
              .string()
              .regex(/^(?:W\/)?"[^"\r\n]+"$/u)
              .optional(),
          }),
          { query: { $select: "categories" } },
        );
        const updated = new Set(current.categories);
        for (const [name, adding] of categories) {
          if (adding) updated.add(name);
          else updated.delete(name);
        }
        patch.categories = [...updated];
        etag = current["@odata.etag"];
      }
      if (isRead !== undefined || categories.size) {
        const changed = await call(path, id, {
          method: "PATCH",
          body: patch,
          ...(etag ? { etag } : {}),
        });
        if (!destination) return changed;
      }
      return call(`${path}/move`, id, {
        method: "POST",
        body: { destinationId: destination },
      });
    },
  };
};
