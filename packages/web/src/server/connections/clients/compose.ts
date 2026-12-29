import { randomUUID } from "node:crypto";

import { ClientError, type FileData, type MailInput } from "./contracts";

const address = /^[a-z\d._+!'#$%&*=?^`{|}~-]+@[a-z\d.-]+$/iu;
function recipient(value: string) {
  if (!address.test(value) || /[\r\n]/u.test(value) || value.length > 254)
    throw new ClientError(
      "Use bare email addresses without names or line breaks.",
    );
  return value;
}
function subject(value: string) {
  if (/[\r\n]/u.test(value))
    throw new ClientError("Remove line breaks from the subject.");
  return (value.match(/.{1,10}/gu) ?? [])
    .map((chunk) => `=?UTF-8?B?${Buffer.from(chunk).toString("base64")}?=`)
    .join("\r\n ");
}
function encoded(data: Uint8Array) {
  return (
    Buffer.from(data)
      .toString("base64")
      .match(/.{1,76}/gu)
      ?.join("\r\n") ?? ""
  );
}
function attachment({ name, data }: FileData) {
  if (!name || /[\r\n]/u.test(name) || Buffer.byteLength(name) > 255)
    throw new ClientError("Use a shorter filename without line breaks.");
  const filename = encodeURIComponent(name)
    .replaceAll("'", "%27")
    .replaceAll("(", "%28")
    .replaceAll(")", "%29")
    .replaceAll("*", "%2A");
  return [
    "Content-Type: application/octet-stream",
    `Content-Disposition: attachment; filename*=UTF-8''${filename}`,
    "Content-Transfer-Encoding: base64",
    "",
    encoded(data),
  ];
}
export function compose(
  input: MailInput,
  draft: boolean,
  reply?: {
    recipient: string;
    subject: string;
    messageId: string;
    threadId: string;
  },
) {
  if (reply && (input.to || input.subject !== undefined))
    throw new ClientError(
      "A reply uses the original sender and subject. Omit to and subject.",
    );
  const to = reply ? [reply.recipient] : (input.to ?? []);
  if (!draft && !to.length && !input.cc?.length && !input.bcc?.length)
    throw new ClientError("Add a recipient before sending.");
  const lines = ["MIME-Version: 1.0"];
  for (const [name, addresses] of Object.entries({
    To: to,
    Cc: input.cc,
    Bcc: input.bcc,
  }))
    if (addresses?.length)
      lines.push(`${name}: ${addresses.map(recipient).join(",\r\n ")}`);
  lines.push(`Subject: ${subject(reply?.subject ?? input.subject ?? "")}`);
  if (reply) {
    if (!/^<[^<>\s]+>$/u.test(reply.messageId))
      throw new ClientError(
        "This message has no usable Message-ID. Compose a new message.",
      );
    lines.push(
      `In-Reply-To: ${reply.messageId}`,
      `References: ${reply.messageId}`,
    );
  }
  const text = [
    "Content-Type: text/plain; charset=UTF-8",
    "Content-Transfer-Encoding: base64",
    "",
    encoded(Buffer.from(input.body)),
  ];
  if (input.files?.length) {
    const boundary = randomUUID();
    lines.push(
      `Content-Type: multipart/mixed; boundary="${boundary}"`,
      "",
      `--${boundary}`,
      ...text,
    );
    for (const file of input.files)
      lines.push(`--${boundary}`, ...attachment(file));
    lines.push(`--${boundary}--`);
  } else lines.push(...text);
  const message = lines.join("\r\n");
  if (Buffer.byteLength(message) > 35 * 1024 * 1024)
    throw new ClientError(
      "The encoded message exceeds 35 MiB. Reduce the attachments or text.",
    );
  return {
    mime: message,
    ...(reply ? { threadId: reply.threadId } : {}),
  };
}
