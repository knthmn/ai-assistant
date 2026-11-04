import { open } from "node:fs/promises";
import { Readable } from "node:stream";

import * as z from "zod";

import { isInlineImage } from "@/definitions/attachment.defn";
import type { Cradle } from "@/server/cradle";
import { resolveSession } from "@/server/endpoints/procedure";

const AttachmentId = z.uuid().toLowerCase();

export async function downloadResponse({
  request,
  cradle,
  attachmentId,
}: {
  request: Request;
  cradle: Cradle;
  attachmentId: string;
}): Promise<Response> {
  const headers = new Headers();
  const session = resolveSession({
    headers: request.headers,
    cradle,
    resHeaders: headers,
  });
  if (session === null) {
    return new Response("Unauthorized", { status: 401, headers });
  }

  const id = AttachmentId.safeParse(attachmentId);
  const attachment = id.success
    ? cradle.message.findAttachment(id.data)
    : undefined;
  if (attachment === undefined) {
    return new Response("Not found", { status: 404, headers });
  }

  const handle = await open(cradle.upload.filePath(attachment), "r").catch(
    () => undefined,
  );
  const info = await handle?.stat().catch(() => undefined);
  if (handle === undefined || info === undefined || !info.isFile()) {
    await handle?.close();
    return new Response("Not found", { status: 404, headers });
  }

  const image = isInlineImage(attachment.mediaType);
  const download = new URL(request.url).searchParams.get("download") === "1";
  headers.set(
    "Content-Type",
    image ? attachment.mediaType : "application/octet-stream",
  );
  headers.set(
    "Content-Disposition",
    contentDisposition(
      image && !download ? "inline" : "attachment",
      attachment.name,
    ),
  );
  headers.set("Content-Length", String(info.size));
  headers.set("X-Content-Type-Options", "nosniff");
  headers.set("Content-Security-Policy", "default-src 'none'; sandbox");
  headers.set("Cache-Control", "no-store");

  if (request.method === "HEAD") {
    await handle.close();
    return new Response(null, { status: 200, headers });
  }
  const body = Readable.toWeb(
    handle.createReadStream(),
  ) as ReadableStream<Uint8Array>;
  return new Response(body, { status: 200, headers });
}

export function contentDisposition(
  type: "inline" | "attachment",
  name: string,
): string {
  const fallback = name.replace(/[^\x20-\x7e]|["\\%]/g, "_");
  const encoded = encodeURIComponent(name).replace(
    /['()*]/g,
    (character) => `%${character.charCodeAt(0).toString(16).toUpperCase()}`,
  );
  return `${type}; filename="${fallback}"; filename*=UTF-8''${encoded}`;
}
