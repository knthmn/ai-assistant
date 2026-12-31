import * as z from "zod";

import {
  ClientError,
  maxAttachmentBytes,
  maxAttachmentCount,
  type MailClient,
  type MailInput,
  type ProviderRequest,
} from "./contracts";
import { directFileLimit, outlookApi, segment } from "./outlookApi";
import { inlineAttachment, uploadAttachment } from "./outlookMailAttachments";

const address = z.object({ emailAddress: z.object({ address: z.string() }) });
const original = z.object({
  from: address.nullish(),
  replyTo: z.array(address).nullish(),
});
const created = z.object({ id: z.string().regex(/^[\w+/=-]+$/u) });
const draft = z.object({
  isDraft: z.boolean(),
  "@odata.etag": z
    .string()
    .regex(/^(?:W\/)?"[^"\r\n]+"$/u)
    .optional(),
});

function recipient(value: string) {
  if (value.length > 254 || !z.regexes.html5Email.test(value))
    throw new ClientError(
      "Use bare email addresses without names or line breaks.",
    );
  return { emailAddress: { address: value } };
}

function failure(error: unknown, detail: string) {
  return error instanceof ClientError
    ? new ClientError(`${error.message} ${detail}`, undefined, error.status)
    : new ClientError(detail);
}

export function outlookMailCompose(
  request: ProviderRequest,
): Pick<MailClient, "draft" | "send"> {
  const call = outlookApi(request);

  async function build(input: MailInput, saving: boolean) {
    const { body, to, cc, bcc, subject, replyTo, files = [] } = input;
    if (replyTo && (to || subject !== undefined))
      throw new ClientError(
        "A reply uses the original reply address and subject. Omit to and subject.",
      );
    if (subject && /[\r\n]/u.test(subject))
      throw new ClientError("Remove line breaks from the subject.");
    if (!saving && !replyTo && !to?.length && !cc?.length && !bcc?.length)
      throw new ClientError("Add a recipient before sending.");
    const total = files.reduce(
      (bytes, file) => bytes + file.data.byteLength,
      0,
    );
    if (files.length > maxAttachmentCount || total > maxAttachmentBytes)
      throw new ClientError(
        `Supply at most ${String(maxAttachmentCount)} files and 24 MiB of attachments.`,
      );
    if (
      files.some(
        ({ name }) =>
          !name || /[\r\n]/u.test(name) || Buffer.byteLength(name) > 255,
      )
    )
      throw new ClientError("Use shorter filenames without line breaks.");
    const reply = replyTo ? `/messages/${segment(replyTo)}` : undefined;
    let toRecipients = to?.map(recipient);
    if (reply) {
      const source = await call(reply, original, {
        query: { $select: "replyTo,from" },
      });
      const targets = source.replyTo?.length
        ? source.replyTo
        : source.from
          ? [source.from]
          : [];
      if (!targets.length)
        throw new ClientError("No reply address. Compose a new message.");
      toRecipients = targets.map(({ emailAddress }) =>
        recipient(emailAddress.address),
      );
    }
    const message = {
      subject,
      body: { contentType: "Text", content: body },
      toRecipients,
      ccRecipients: cc?.map(recipient),
      bccRecipients: bcc?.map(recipient),
    };
    return { reply, message, files, large: total > directFileLimit };
  }

  async function check(id: string) {
    const existing = await call(`/messages/${segment(id)}`, draft, {
      query: { $select: "isDraft" },
    });
    if (!existing.isDraft)
      throw new ClientError("This message is not a draft. Check the draft ID.");
    const etag = existing["@odata.etag"];
    return etag ? { etag } : {};
  }

  async function remove(id: string, previous?: string) {
    const version = await check(id);
    if (previous && version.etag !== previous)
      throw new ClientError("The original draft changed and was not deleted.");
    await call(`/messages/${segment(id)}`, z.null(), {
      method: "DELETE",
      ...version,
    });
    return { id };
  }

  async function save({
    reply,
    message,
    files,
  }: Awaited<ReturnType<typeof build>>) {
    const { id } = reply
      ? await call(`${reply}/createReply`, created, { method: "POST" })
      : await call("/messages", created, { method: "POST", body: message });
    try {
      if (reply)
        await call(`/messages/${segment(id)}`, created, {
          method: "PATCH",
          body: message,
        });
      for (const file of files) await uploadAttachment(request, id, file);
    } catch (error) {
      try {
        await remove(id);
      } catch {
        throw failure(
          error,
          `Nothing was sent. Could not confirm cleanup of unfinished draft ${id}. Check it in Outlook.`,
        );
      }
      throw failure(
        error,
        "Nothing was sent. The unfinished draft was deleted.",
      );
    }
    return { id };
  }

  async function sendDraft(id: string) {
    const version = await check(id);
    await call(`/messages/${segment(id)}/send`, z.null(), {
      method: "POST",
      ...version,
    });
    return { id, accepted: true };
  }

  return {
    async draft({ draftId, message }) {
      if (!message) {
        if (!draftId) throw new ClientError("Supply the draft ID to delete.");
        return remove(draftId);
      }
      const previous = draftId ? await check(draftId) : undefined;
      const replacement = await save(await build(message, true));
      if (draftId) {
        try {
          await remove(draftId, previous?.etag);
        } catch (error) {
          throw failure(
            error,
            `Saved new draft ${replacement.id}. Check the original before retrying deletion.`,
          );
        }
      }
      return replacement;
    },
    async send(input) {
      if ("draftId" in input) return sendDraft(input.draftId);
      const built = await build(input, false);
      if (built.large) {
        const { id } = await save(built);
        try {
          return await sendDraft(id);
        } catch (error) {
          throw failure(
            error,
            `Could not confirm sending draft ${id}. Check Sent Items and Drafts before retrying.`,
          );
        }
      }
      const { files, reply, message } = built;
      await call(reply ? `${reply}/reply` : "/sendMail", z.null(), {
        method: "POST",
        body: {
          message: {
            ...message,
            attachments: files.length ? files.map(inlineAttachment) : undefined,
          },
        },
      });
      return { accepted: true };
    },
  };
}
