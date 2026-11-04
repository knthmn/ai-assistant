import { rename, rm } from "node:fs/promises";

import sharp from "sharp";
import { v7 } from "uuid";

import type { ImageSize } from "@/server/uploads/thumbnail";

export const PREVIEW_IMAGE_MAX_BYTES = 5 * 1024 * 1024;
export const PREVIEW_IMAGE_MAX_WIDTH = 1200;
export const PREVIEW_IMAGE_MIN_SIDE = 32;
export const PREVIEW_IMAGE_MAX_INPUT_PIXELS = 25_000_000;
export const PREVIEW_IMAGE_MEDIA_TYPE = "image/webp";

const RASTER_FORMATS: ReadonlySet<string> = new Set([
  "png",
  "jpeg",
  "gif",
  "webp",
  "avif",
  "heif",
]);

const AVIF_BRANDS: ReadonlySet<string> = new Set(["avif", "avis"]);

function ascii(bytes: Uint8Array, start: number, end: number): string {
  return Buffer.from(bytes.subarray(start, end)).toString("latin1");
}

function startsWith(bytes: Uint8Array, prefix: readonly number[]): boolean {
  return prefix.every((value, index) => bytes[index] === value);
}

function isAvif(bytes: Uint8Array): boolean {
  if (bytes.length < 16 || ascii(bytes, 4, 8) !== "ftyp") return false;
  const boxSize = Buffer.from(bytes.subarray(0, 4)).readUInt32BE(0);
  const end = Math.min(boxSize, bytes.length);
  if (AVIF_BRANDS.has(ascii(bytes, 8, 12))) return true;
  for (let offset = 16; offset + 4 <= end; offset += 4) {
    if (AVIF_BRANDS.has(ascii(bytes, offset, offset + 4))) return true;
  }
  return false;
}

export function sniffRasterImage(bytes: Uint8Array): boolean {
  return (
    startsWith(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]) ||
    startsWith(bytes, [0xff, 0xd8, 0xff]) ||
    ascii(bytes, 0, 6) === "GIF87a" ||
    ascii(bytes, 0, 6) === "GIF89a" ||
    (ascii(bytes, 0, 4) === "RIFF" && ascii(bytes, 8, 12) === "WEBP") ||
    isAvif(bytes)
  );
}

export function isRasterImageType(mediaType: string): boolean {
  return (
    (mediaType.startsWith("image/") && !mediaType.startsWith("image/svg")) ||
    mediaType === "application/octet-stream" ||
    mediaType === "binary/octet-stream"
  );
}

export async function writePreviewImage(
  source: Uint8Array,
  target: string,
): Promise<ImageSize> {
  if (!sniffRasterImage(source)) {
    throw new Error("The file is not a PNG, JPEG, GIF, WebP or AVIF image");
  }
  const image = sharp(source, {
    limitInputPixels: PREVIEW_IMAGE_MAX_INPUT_PIXELS,
    autoOrient: true,
    animated: false,
    failOn: "error",
  });
  const { format, autoOrient } = await image.metadata();
  if (!RASTER_FORMATS.has(format)) {
    throw new Error(`Unsupported image format ${format}`);
  }
  if (
    autoOrient.width < PREVIEW_IMAGE_MIN_SIDE ||
    autoOrient.height < PREVIEW_IMAGE_MIN_SIDE
  ) {
    throw new Error("The image is too small for a preview");
  }
  const temporary = `${target}.${v7()}.tmp`;
  try {
    const info = await image
      .resize({ width: PREVIEW_IMAGE_MAX_WIDTH, withoutEnlargement: true })
      .webp({ quality: 80 })
      .toFile(temporary);
    await rename(temporary, target);
    return { width: info.width, height: info.height };
  } catch (error) {
    await rm(temporary, { force: true });
    throw error;
  }
}
