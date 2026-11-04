import { type FileHandle, open } from "node:fs/promises";
import { Readable } from "node:stream";

import * as z from "zod";

import { isInlineImage, isServedInline } from "@/definitions/attachment.defn";
import type { Cradle } from "@/server/cradle";
import { resolveSession } from "@/server/endpoints/procedure";
import type { StoredAttachment } from "@/server/services/MessageService";
import { THUMBNAIL_MEDIA_TYPE } from "@/server/uploads/thumbnail";

const AttachmentId = z.uuid().toLowerCase();

const SANDBOX_CSP = "default-src 'none'; sandbox";
export const IMMUTABLE_CACHE = "private, max-age=31536000, immutable";
const FALLBACK_CACHE = "private, max-age=3600";

type AttachmentRequest = {
  request: Request;
  cradle: Cradle;
  attachmentId: string;
};

export type OpenFile = { handle: FileHandle; size: number };

export async function downloadResponse({
  request,
  cradle,
  attachmentId,
}: AttachmentRequest): Promise<Response> {
  const found = findAttachment({ request, cradle, attachmentId });
  if (found instanceof Response) return found;
  const { attachment, headers } = found;

  const file = await openFile(cradle.upload.filePath(attachment));
  if (file === undefined) {
    return new Response("Not found", { status: 404, headers });
  }

  const download = new URL(request.url).searchParams.get("download") === "1";
  setOriginalHeaders(headers, attachment, download ? "attachment" : "inline");
  headers.set("Cache-Control", "no-store");
  return fileResponse(request, file, headers);
}

export async function thumbnailResponse({
  request,
  cradle,
  attachmentId,
}: AttachmentRequest): Promise<Response> {
  const found = findAttachment({ request, cradle, attachmentId });
  if (found instanceof Response) return found;
  const { attachment, headers } = found;
  if (!isInlineImage(attachment.mediaType)) {
    return new Response("Not found", { status: 404, headers });
  }

  const thumbnail = await cradle.thumbnail.ensure(
    attachment,
    cradle.upload.filePath(attachment),
  );
  const file = thumbnail === undefined ? undefined : await openFile(thumbnail);
  if (file === undefined) {
    const original = await openFile(cradle.upload.filePath(attachment));
    if (original === undefined) {
      return new Response("Not found", { status: 404, headers });
    }
    setOriginalHeaders(headers, attachment, "inline");
    headers.set("Cache-Control", FALLBACK_CACHE);
    return fileResponse(request, original, headers);
  }
  headers.set("Content-Type", THUMBNAIL_MEDIA_TYPE);
  headers.set(
    "Content-Disposition",
    contentDisposition("inline", thumbnailName(attachment.name)),
  );
  setSafetyHeaders(headers);
  headers.set("Cache-Control", IMMUTABLE_CACHE);
  return fileResponse(request, file, headers);
}

function findAttachment({
  request,
  cradle,
  attachmentId,
}: AttachmentRequest):
  | { attachment: StoredAttachment; headers: Headers }
  | Response {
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
  return { attachment, headers };
}

export async function openFile(path: string): Promise<OpenFile | undefined> {
  const handle = await open(path, "r").catch(() => undefined);
  const info = await handle?.stat().catch(() => undefined);
  if (handle === undefined || info === undefined || !info.isFile()) {
    await handle?.close();
    return undefined;
  }
  return { handle, size: info.size };
}

function setOriginalHeaders(
  headers: Headers,
  attachment: StoredAttachment,
  disposition: "inline" | "attachment",
): void {
  const inline = isServedInline(attachment.mediaType);
  headers.set(
    "Content-Type",
    inline ? attachment.mediaType : "application/octet-stream",
  );
  headers.set(
    "Content-Disposition",
    contentDisposition(inline ? disposition : "attachment", attachment.name),
  );
  setSafetyHeaders(headers);
}

export function setSafetyHeaders(headers: Headers): void {
  headers.set("X-Content-Type-Options", "nosniff");
  headers.set("Content-Security-Policy", SANDBOX_CSP);
}

export type ByteRange = { start: number; end: number };

const RANGE_PATTERN = /^bytes=(\d*)-(\d*)$/;

export function parseRange(
  header: string | null,
  size: number,
): ByteRange | "unsatisfiable" | undefined {
  const match = header === null ? null : RANGE_PATTERN.exec(header.trim());
  if (match === null) return undefined;
  const [, first = "", last = ""] = match;
  if (first === "" && last === "") return undefined;
  const start = first === "" ? undefined : Number(first);
  const end = last === "" ? undefined : Number(last);
  if (
    (start !== undefined && !Number.isSafeInteger(start)) ||
    (end !== undefined && !Number.isSafeInteger(end))
  ) {
    return undefined;
  }
  if (start === undefined) {
    if (end === undefined || end === 0 || size === 0) return "unsatisfiable";
    return { start: Math.max(0, size - end), end: size - 1 };
  }
  if (end !== undefined && end < start) return undefined;
  if (start >= size) return "unsatisfiable";
  return { start, end: Math.min(end ?? size - 1, size - 1) };
}

function requestedRange(
  request: Request,
  size: number,
): ByteRange | "unsatisfiable" | undefined {
  if (request.headers.has("If-Range")) return undefined;
  return parseRange(request.headers.get("Range"), size);
}

export async function fileResponse(
  request: Request,
  { handle, size }: OpenFile,
  headers: Headers,
): Promise<Response> {
  headers.set("Accept-Ranges", "bytes");
  const range = requestedRange(request, size);
  if (range === "unsatisfiable") {
    await handle.close();
    headers.set("Content-Range", `bytes */${String(size)}`);
    return new Response(null, { status: 416, headers });
  }
  const status = range === undefined ? 200 : 206;
  if (range !== undefined) {
    headers.set(
      "Content-Range",
      `bytes ${String(range.start)}-${String(range.end)}/${String(size)}`,
    );
  }
  headers.set(
    "Content-Length",
    String(range === undefined ? size : range.end - range.start + 1),
  );
  if (request.method === "HEAD") {
    await handle.close();
    return new Response(null, { status, headers });
  }
  const body = Readable.toWeb(
    handle.createReadStream(range ?? {}),
  ) as ReadableStream<Uint8Array>;
  return new Response(body, { status, headers });
}

function thumbnailName(name: string): string {
  const dot = name.lastIndexOf(".");
  return `${dot > 0 ? name.slice(0, dot) : name}.webp`;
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
