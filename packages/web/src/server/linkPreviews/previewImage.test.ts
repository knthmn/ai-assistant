// @vitest-environment node
import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import sharp from "sharp";
import { afterEach, beforeEach, describe, expect, it } from "vite-plus/test";

import {
  isRasterImageType,
  sniffRasterImage,
  writePreviewImage,
} from "@/server/linkPreviews/previewImage";

function solid(width: number, height: number) {
  return sharp({
    create: { width, height, channels: 3, background: "#3060c0" },
  });
}

describe("writePreviewImage", () => {
  let dir: string;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "link-preview-image-"));
  });

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it("re-encodes to WebP of at most 1200 px wide", async () => {
    const target = join(dir, "wide.webp");
    const size = await writePreviewImage(
      await solid(2400, 1260).jpeg().toBuffer(),
      target,
    );
    expect(size).toEqual({ width: 1200, height: 630 });
    expect(await sharp(target).metadata()).toMatchObject({
      format: "webp",
      width: 1200,
      height: 630,
    });
  });

  it("keeps a smaller image at its size", async () => {
    const target = join(dir, "small.webp");
    expect(
      await writePreviewImage(await solid(600, 300).png().toBuffer(), target),
    ).toEqual({ width: 600, height: 300 });
  });

  it.each([
    [
      "SVG",
      Buffer.from(
        '<svg xmlns="http://www.w3.org/2000/svg" width="200" height="100"><rect width="200" height="100"/></svg>',
      ),
    ],
    ["HTML", Buffer.from("<!doctype html><title>Not an image</title>")],
    ["a tracking pixel", null],
  ])("rejects %s and leaves no file", async (_name, bytes) => {
    const source = bytes ?? (await solid(1, 1).png().toBuffer());
    await expect(
      writePreviewImage(source, join(dir, "bad.webp")),
    ).rejects.toThrow();
    expect(await readdir(dir)).toEqual([]);
  });
});

describe("sniffRasterImage", () => {
  it("accepts the raster formats by their first bytes", async () => {
    for (const format of ["png", "jpeg", "gif", "webp", "avif"] as const) {
      expect(
        sniffRasterImage(await solid(40, 40).toFormat(format).toBuffer()),
      ).toBe(true);
    }
  });

  it("rejects SVG, TIFF and HTML before any decoder sees them", async () => {
    expect(
      sniffRasterImage(
        Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="64"/>'),
      ),
    ).toBe(false);
    expect(sniffRasterImage(await solid(40, 40).tiff().toBuffer())).toBe(false);
    expect(sniffRasterImage(Buffer.from("<!doctype html>"))).toBe(false);
    expect(sniffRasterImage(new Uint8Array())).toBe(false);
  });

  it("does not call sharp for a file that is not a raster image", async () => {
    await expect(
      writePreviewImage(
        Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="64"/>'),
        "/nonexistent/never-written.webp",
      ),
    ).rejects.toThrow("not a PNG, JPEG, GIF, WebP or AVIF image");
  });
});

describe("isRasterImageType", () => {
  it("accepts image types and generic binary, but not SVG", () => {
    expect(isRasterImageType("image/png")).toBe(true);
    expect(isRasterImageType("application/octet-stream")).toBe(true);
    expect(isRasterImageType("image/svg+xml")).toBe(false);
    expect(isRasterImageType("text/html")).toBe(false);
  });
});
