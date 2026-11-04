import { mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

// @vitest-environment node
import sharp from "sharp";
import { afterEach, beforeEach, describe, expect, it } from "vite-plus/test";

import { writeThumbnail } from "@/server/uploads/thumbnail";

function solid(width: number, height: number, background = "#c03030") {
  return sharp({ create: { width, height, channels: 3, background } });
}

describe("writeThumbnail", () => {
  let dir: string;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "thumbnail-test-"));
  });

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  async function source(name: string, bytes: Buffer) {
    const path = join(dir, name);
    await writeFile(path, bytes);
    return path;
  }

  it("writes a WebP of at most 640 px and returns the original size", async () => {
    const input = await source(
      "wide.png",
      await solid(2000, 1000).png().toBuffer(),
    );
    const target = join(dir, "wide.webp");

    const size = await writeThumbnail(input, target);

    expect(size).toEqual({ width: 2000, height: 1000 });
    const meta = await sharp(target).metadata();
    expect(meta).toMatchObject({ format: "webp", width: 640, height: 320 });
  });

  it("does not enlarge a small image", async () => {
    const input = await source(
      "small.jpg",
      await solid(120, 80).jpeg().toBuffer(),
    );
    const target = join(dir, "small.webp");

    await writeThumbnail(input, target);

    expect(await sharp(target).metadata()).toMatchObject({
      width: 120,
      height: 80,
    });
  });

  it("applies the EXIF orientation", async () => {
    const input = await source(
      "rotated.jpg",
      await solid(800, 400).jpeg().withMetadata({ orientation: 6 }).toBuffer(),
    );
    const target = join(dir, "rotated.webp");

    const size = await writeThumbnail(input, target);

    expect(size).toEqual({ width: 400, height: 800 });
    const meta = await sharp(target).metadata();
    expect(meta).toMatchObject({ width: 320, height: 640 });
    expect(meta.orientation).toBeUndefined();
  });

  it("uses the first frame of an animated image", async () => {
    const frames = await Promise.all([
      solid(100, 50, "#ff0000").png().toBuffer(),
      solid(100, 50, "#0000ff").png().toBuffer(),
    ]);
    const input = await source(
      "animated.gif",
      await sharp(frames, { join: { animated: true } })
        .gif()
        .toBuffer(),
    );
    expect((await sharp(input).metadata()).pages).toBe(2);
    const target = join(dir, "animated.webp");

    const size = await writeThumbnail(input, target);

    expect(size).toEqual({ width: 100, height: 50 });
    const output = sharp(target);
    expect((await output.metadata()).pages ?? 1).toBe(1);
    const { dominant } = await output.stats();
    expect(dominant.r).toBeGreaterThan(dominant.b);
  });

  it("rejects an image above the pixel limit and leaves no file", async () => {
    const input = await source(
      "big.png",
      await solid(400, 400).png().toBuffer(),
    );
    const target = join(dir, "big.webp");

    await expect(
      writeThumbnail(input, target, { maxInputPixels: 100 * 100 }),
    ).rejects.toThrow();

    expect(await readdir(dir)).toEqual(["big.png"]);
  });

  it("rejects data that is not an image", async () => {
    const input = await source("fake.png", Buffer.from("not an image"));

    await expect(
      writeThumbnail(input, join(dir, "fake.webp")),
    ).rejects.toThrow();
  });

  it("rejects an image format other than PNG, JPEG, GIF and WebP", async () => {
    const input = await source(
      "photo.tiff",
      await solid(50, 50).tiff().toBuffer(),
    );

    await expect(
      writeThumbnail(input, join(dir, "photo.webp")),
    ).rejects.toThrow(/tiff/);
  });
});
