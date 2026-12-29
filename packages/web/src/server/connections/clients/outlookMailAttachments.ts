import * as z from "zod";

import {
  ClientError,
  maxAttachmentBytes,
  type Attachment,
  type FileData,
  type ProviderRequest,
} from "./contracts";
import { graphRoot, outlookApi, segment } from "./outlookApi";

const reference = "#microsoft.graph.referenceAttachment";
const item = "#microsoft.graph.itemAttachment";
const file = "#microsoft.graph.fileAttachment";
export const attachmentFields = "id,name,size,contentType";
export const attachment = z.object({
  "@odata.type": z.enum([reference, item, file]),
  id: z.string().min(1),
  name: z.string().nullish(),
  size: z.int().nonnegative(),
  contentType: z.string().nullish(),
  sourceUrl: z.string().nullish(),
});

export function describeAttachment(
  raw: z.output<typeof attachment>,
  webLink?: string | null,
): Attachment {
  const { id, size } = raw;
  let name = raw.name || "attachment";
  if (raw["@odata.type"] === reference) {
    const link = URL.parse(raw.sourceUrl || webLink || "");
    if (link?.protocol === "https:" && !link.username && !link.password)
      return { id, name, size, link: link.href };
    name += " (cloud link)";
  }
  if (raw["@odata.type"] === item) {
    const extension = raw.contentType?.startsWith("text/calendar")
      ? ".ics"
      : raw.contentType?.startsWith("text/vcard")
        ? ".vcf"
        : ".eml";
    if (name.toLowerCase().endsWith(extension))
      name = name.slice(0, -extension.length);
    name = name.slice(0, 116) + extension;
  }
  return { id, name, size };
}

export async function downloadAttachment(
  request: ProviderRequest,
  messageId: string,
  attachmentId: string,
): Promise<FileData> {
  const path = `/messages/${segment(messageId)}/attachments/${segment(attachmentId)}`;
  const raw = await outlookApi(request)(path, attachment, {
    query: { $select: attachmentFields },
  });
  if (raw["@odata.type"] === reference)
    throw new ClientError(
      "Cloud links cannot be downloaded. Use mail_read to see the link.",
    );
  const tooLarge = new ClientError(
    "Attachment exceeds the 24 MiB download limit.",
  );
  if (raw.size > maxAttachmentBytes) throw tooLarge;
  const response = await request({
    method: "GET",
    url: `${graphRoot}${path}/$value`,
    headers: { Prefer: 'IdType="ImmutableId"' },
    binary: true,
  });
  if (response.status !== 200)
    throw new ClientError("Attachment download failed.");
  const data = new Uint8Array(await response.arrayBuffer());
  if (data.byteLength > maxAttachmentBytes) throw tooLarge;
  if (raw["@odata.type"] === file && data.byteLength !== raw.size)
    throw new ClientError("Incomplete attachment. Read the message again.");
  return { name: describeAttachment(raw).name, data };
}

export function inlineAttachment({ name, data }: FileData) {
  return {
    "@odata.type": file,
    name,
    contentType: "application/octet-stream",
    contentBytes: Buffer.from(data).toString("base64"),
  };
}

const uploadSessionMinimum = 3_000_000;
const chunkSize = 2 * 1024 * 1024;
const progress = z.object({ nextExpectedRanges: z.tuple([z.string()]) });

function expectsOffset(ranges: [string], offset: number) {
  return ranges[0] === String(offset) || ranges[0] === `${String(offset)}-`;
}

export async function uploadAttachment(
  request: ProviderRequest,
  draftId: string,
  input: FileData,
) {
  const call = outlookApi(request);
  const path = `/messages/${segment(draftId)}/attachments`;
  const { name, data } = input;
  const size = data.byteLength;
  if (size < uploadSessionMinimum) {
    await call(path, z.object({ id: z.string().min(1) }), {
      method: "POST",
      body: inlineAttachment(input),
    });
    return;
  }
  const { uploadUrl, nextExpectedRanges } = await call(
    `${path}/createUploadSession`,
    progress.partial().extend({ uploadUrl: z.string() }),
    {
      method: "POST",
      body: { AttachmentItem: { attachmentType: "file", name, size } },
    },
  );
  const url = URL.parse(uploadUrl);
  if (
    url?.protocol !== "https:" ||
    url.origin !== "https://outlook.office.com" ||
    url.username ||
    url.password ||
    url.hash
  )
    throw new ClientError("Microsoft returned an invalid upload address.");
  const incomplete = new ClientError(
    "Microsoft did not confirm the attachment upload.",
  );
  if (nextExpectedRanges && !expectsOffset(nextExpectedRanges, 0))
    throw incomplete;
  for (let start = 0; start < size; start += chunkSize) {
    const end = Math.min(start + chunkSize, size);
    const result = await request({
      method: "PUT",
      url: uploadUrl,
      upload: true,
      headers: {
        "Content-Range": `bytes ${String(start)}-${String(end - 1)}/${String(size)}`,
      },
      body: data.subarray(start, end),
    });
    if (end === size && result.status === 201) return;
    if (end === size || result.status !== 200) throw incomplete;
    const next = progress.safeParse(await result.json());
    if (!next.success || !expectsOffset(next.data.nextExpectedRanges, end))
      throw incomplete;
  }
}
