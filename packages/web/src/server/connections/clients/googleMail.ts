import { randomUUID } from "node:crypto";

import * as z from "zod";

import { compose } from "./compose";
import {
  ClientError,
  type MailClient,
  type CreateClient,
  type MailInput,
  type Message,
} from "./contracts";
import { googleApi, segment } from "./googleApi";

export const maxAttachmentBytes = 24 * 1024 * 1024;
const id = z.object({ id: z.string().min(1) });
const body = z.object({
  data: z.string().optional(),
  size: z.int().nonnegative(),
  attachmentId: z.string().optional(),
});
const part = z.object({
  partId: z.string().optional(),
  filename: z.string().default(""),
  mimeType: z.string().default(""),
  body: body.optional(),
  get parts(): z.ZodDefault<z.ZodArray<typeof part>> {
    return z.array(part).default([]);
  },
});
const message = id.extend({
  threadId: z.string(),
  snippet: z.string().default(""),
  labelIds: z.array(z.string()).default([]),
  payload: part.extend({
    headers: z
      .array(z.object({ name: z.string(), value: z.string() }))
      .default([]),
  }),
});
type Part = z.output<typeof part>;
type Raw = z.output<typeof message>;
function flatten(p: Part): Part[] {
  return [p, ...p.parts.flatMap(flatten)];
}
function header(raw: Raw, name: string) {
  return (
    raw.payload.headers.find((h) => h.name.toLowerCase() === name)?.value ?? ""
  );
}
function attachmentId(part: Part) {
  return `part:${part.partId ?? "root"}`;
}
function isFile(part: Part) {
  return !!part.filename || !!part.body?.attachmentId;
}
function parse(raw: Raw, full: boolean): Message {
  const result: Message = {
    id: raw.id,
    threadId: raw.threadId,
    from: header(raw, "from"),
    to: header(raw, "to"),
    subject: header(raw, "subject"),
    date: header(raw, "date"),
    snippet: raw.snippet,
    labels: raw.labelIds,
  };
  if (full) {
    const parts = flatten(raw.payload);
    result.attachments = parts.filter(isFile).map((p) => ({
      id: attachmentId(p),
      name: p.filename || "attachment",
      size: p.body?.size ?? 0,
    }));
    const texts = parts.filter((p) => !isFile(p) && p.body?.data);
    const plain = texts.filter((p) => p.mimeType === "text/plain");
    result.text = (
      plain.length ? plain : texts.filter((p) => p.mimeType === "text/html")
    )
      .map((p) => Buffer.from(p.body?.data ?? "", "base64url").toString())
      .join("\n");
  }
  return result;
}
export const createGoogleMail: CreateClient<MailClient> = (request) => {
  const call = googleApi(
    request,
    "https://gmail.googleapis.com/gmail/v1/users/me/",
  );
  function get(value: string, format = "full") {
    return call(`messages/${segment(value)}`, message, { query: { format } });
  }
  async function build(input: MailInput, draft: boolean) {
    if (input.replyTo === undefined) return compose(input, draft);
    const raw = await get(input.replyTo, "metadata");
    const address = (header(raw, "reply-to") || header(raw, "from")).trim();
    return compose(input, draft, {
      recipient: /^[^<>]*<([^<>]+)>$/u.exec(address)?.[1] ?? address,
      subject: header(raw, "subject"),
      messageId: header(raw, "message-id"),
      threadId: raw.threadId,
    });
  }
  async function upload(
    path: string,
    method: "PUT" | "POST",
    input: MailInput,
    draft: boolean,
  ) {
    const { threadId, mime } = await build(input, draft);
    const metadata = draft ? { message: { threadId } } : { threadId };
    const boundary = randomUUID();
    const body = [
      `--${boundary}`,
      "Content-Type: application/json; charset=UTF-8",
      "",
      JSON.stringify(metadata),
      `--${boundary}`,
      "Content-Type: message/rfc822",
      "",
      mime,
      `--${boundary}--`,
      "",
    ].join("\r\n");
    const response = await request({
      method,
      url: `https://gmail.googleapis.com/upload/gmail/v1/users/me/${path}?uploadType=multipart`,
      headers: { "Content-Type": `multipart/related; boundary="${boundary}"` },
      body,
    });
    if (!response.ok)
      throw new ClientError(
        "Upload failed. Check the message and attachments.",
      );
    return id.parse(await response.json());
  }
  return {
    async search({ query, pageToken, limit, labels }) {
      if (labels)
        return call(
          "labels",
          z.object({ labels: z.array(id.extend({ name: z.string() })) }),
        );
      const page = await call(
        "messages",
        z.object({
          messages: z.array(id).default([]),
          nextPageToken: z.string().optional(),
        }),
        { query: { q: query, maxResults: limit ?? 10, pageToken } },
      );
      const messages: Message[] = [];
      for (const m of page.messages)
        messages.push(parse(await get(m.id, "metadata"), false));
      return {
        ...(page.nextPageToken ? { next: page.nextPageToken } : {}),
        messages,
      };
    },
    async read({ messageId, thread }) {
      const raw = await get(messageId, thread ? "metadata" : "full");
      if (!thread) return [parse(raw, true)];
      const result = await call(
        `threads/${segment(raw.threadId)}`,
        z.object({ messages: z.array(message) }),
      );
      return result.messages.map((m) => parse(m, true));
    },
    async download({ messageId, attachmentId: target }) {
      const raw = await get(messageId);
      const file = flatten(raw.payload).find(
        (p) => isFile(p) && attachmentId(p) === target,
      );
      if (!file?.body)
        throw new ClientError(
          "Attachment not found. Use mail_read for its IDs.",
        );
      if (file.body.size > maxAttachmentBytes)
        throw new ClientError("Attachment exceeds the 24 MiB download limit.");
      const data = file.body.attachmentId
        ? (
            await call(
              `messages/${segment(messageId)}/attachments/${segment(file.body.attachmentId)}`,
              body,
            )
          ).data
        : file.body.data;
      if (
        data === undefined ||
        !/^[\w-]*={0,2}$/u.test(data) ||
        Buffer.byteLength(data, "base64url") !== file.body.size
      )
        throw new ClientError("Incomplete attachment. Read the message again.");
      return {
        name: file.filename || "attachment",
        data: Buffer.from(data, "base64url"),
      };
    },
    async draft({ draftId, message }) {
      const path = draftId ? `drafts/${segment(draftId)}` : "drafts";
      if (!message) {
        if (!draftId) throw new ClientError("Supply the draft ID to delete.");
        await call(path, z.null(), { method: "DELETE" });
        return { id: draftId };
      }
      return upload(path, draftId ? "PUT" : "POST", message, true);
    },
    async organize({ messageId, add, remove }) {
      if (!add?.length && !remove?.length)
        throw new ClientError("Supply labels to add or remove.");
      return call(`messages/${segment(messageId)}/modify`, id, {
        method: "POST",
        body: { addLabelIds: add, removeLabelIds: remove },
      });
    },
    async send(input) {
      if ("draftId" in input)
        return call("drafts/send", id, {
          method: "POST",
          body: { id: input.draftId },
        });
      return upload("messages/send", "POST", input, false);
    },
  };
};
