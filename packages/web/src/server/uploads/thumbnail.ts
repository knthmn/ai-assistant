import { rename, rm } from "node:fs/promises";

import sharp from "sharp";
import { v7 } from "uuid";

export const THUMBNAIL_MAX_SIDE = 640;
export const THUMBNAIL_MAX_INPUT_PIXELS = 100_000_000;
export const THUMBNAIL_MEDIA_TYPE = "image/webp";

const THUMBNAIL_FORMATS: ReadonlySet<string> = new Set([
  "png",
  "jpeg",
  "gif",
  "webp",
]);

export type ImageSize = { width: number; height: number };

export async function writeThumbnail(
  source: string,
  target: string,
  options: { maxInputPixels?: number } = {},
): Promise<ImageSize> {
  const image = sharp(source, {
    limitInputPixels: options.maxInputPixels ?? THUMBNAIL_MAX_INPUT_PIXELS,
    autoOrient: true,
    animated: false,
    failOn: "error",
  });
  const { format, autoOrient } = await image.metadata();
  if (!THUMBNAIL_FORMATS.has(format)) {
    throw new Error(`Unsupported image format ${format}`);
  }
  const temporary = `${target}.${v7()}.tmp`;
  try {
    await image
      .resize(THUMBNAIL_MAX_SIDE, THUMBNAIL_MAX_SIDE, {
        fit: "inside",
        withoutEnlargement: true,
      })
      .webp({ quality: 80 })
      .toFile(temporary);
    await rename(temporary, target);
  } catch (error) {
    await rm(temporary, { force: true });
    throw error;
  }
  return { width: autoOrient.width, height: autoOrient.height };
}
