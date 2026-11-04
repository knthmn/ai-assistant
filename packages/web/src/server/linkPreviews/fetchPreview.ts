import type { ImageSize } from "@/server/uploads/thumbnail";
import { WebError } from "@/server/web/errors";
import {
  PUBLIC_HTTP_USER_AGENT,
  type PublicHttp,
} from "@/server/web/publicHttp";

import { decodeHtml, parseHead } from "./parseHead";
import {
  isRasterImageType,
  PREVIEW_IMAGE_MAX_BYTES,
  writePreviewImage,
} from "./previewImage";
import { hasDefaultPort, skipPreview } from "./skipRules";

export const LINK_PREVIEW_TIMEOUT_MS = 5_000;
export const LINK_PREVIEW_HTML_MAX_BYTES = 512 * 1024;
export const LINK_PREVIEW_USER_AGENT = `${PUBLIC_HTTP_USER_AGENT} (link preview)`;

export type FetchedPreview =
  | {
      status: "ready" | "none";
      title: string;
      description: string;
      siteName: string;
      image: ImageSize | null;
    }
  | { status: "failed"; error: unknown };

const EMPTY = { title: "", description: "", siteName: "", image: null };

export async function fetchPreview(input: {
  http: PublicHttp;
  url: string;
  appOrigin: string;
  imagePath: string;
  signal: AbortSignal;
  timeoutMs?: number;
  onImageError?: (error: unknown) => void;
}): Promise<FetchedPreview> {
  const { http } = input;
  const signal = AbortSignal.any([
    input.signal,
    AbortSignal.timeout(input.timeoutMs ?? LINK_PREVIEW_TIMEOUT_MS),
  ]);
  let page;
  try {
    page = await http(input.url, {
      signal,
      allowUrl: (url) => !skipPreview(url, input.appOrigin),
      maxBytes: LINK_PREVIEW_HTML_MAX_BYTES,
      oversize: "truncate",
      accept: "text/html",
      userAgent: LINK_PREVIEW_USER_AGENT,
      acceptContentType: (mediaType) => mediaType === "text/html",
    });
  } catch (error) {
    input.signal.throwIfAborted();
    if (
      error instanceof WebError &&
      (error.code === "BLOCKED_URL" || error.code === "UNSUPPORTED_CONTENT")
    ) {
      return { status: "none", ...EMPTY };
    }
    return { status: "failed", error };
  }
  const meta = parseHead(decodeHtml(page.body, page.contentType), page.url);
  let image: ImageSize | null = null;
  if (meta.imageUrl !== undefined) {
    try {
      const file = await http(meta.imageUrl, {
        signal,
        allowUrl: hasDefaultPort,
        maxBytes: PREVIEW_IMAGE_MAX_BYTES,
        oversize: "reject",
        accept: "image/avif,image/webp,image/png,image/jpeg,image/gif",
        userAgent: LINK_PREVIEW_USER_AGENT,
        acceptContentType: isRasterImageType,
      });
      image = await writePreviewImage(file.body, input.imagePath);
    } catch (error) {
      input.signal.throwIfAborted();
      input.onImageError?.(error);
    }
  }
  return {
    status: meta.title !== "" || image !== null ? "ready" : "none",
    title: meta.title,
    description: meta.description,
    siteName: meta.siteName,
    image,
  };
}
