import * as z from "zod";

import type { Cradle } from "@/server/cradle";
import { resolveSession } from "@/server/endpoints/procedure";
import { PREVIEW_IMAGE_MEDIA_TYPE } from "@/server/linkPreviews/previewImage";
import {
  fileResponse,
  IMMUTABLE_CACHE,
  openFile,
  setSafetyHeaders,
} from "@/server/uploads/downloadResponse";

const PreviewId = z.uuid().toLowerCase();

export async function linkPreviewImageResponse({
  request,
  cradle,
  previewId,
}: {
  request: Request;
  cradle: Cradle;
  previewId: string;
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
  const id = PreviewId.safeParse(previewId);
  const path = id.success ? cradle.linkPreview.findImage(id.data) : undefined;
  const file = path === undefined ? undefined : await openFile(path);
  if (file === undefined) {
    return new Response("Not found", { status: 404, headers });
  }
  headers.set("Content-Type", PREVIEW_IMAGE_MEDIA_TYPE);
  setSafetyHeaders(headers);
  headers.set("Cache-Control", IMMUTABLE_CACHE);
  return fileResponse(request, file, headers);
}
