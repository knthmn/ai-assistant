import { access, rm } from "node:fs/promises";

// @vitest-environment node
import sharp from "sharp";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import { useTestDependencies } from "@/server/testUtils";
import { writeThumbnail } from "@/server/uploads/thumbnail";

vi.mock(import("@/server/uploads/thumbnail"), async (importOriginal) => {
  const original = await importOriginal();
  return { ...original, writeThumbnail: vi.fn(original.writeThumbnail) };
});

async function* chunks(bytes: Uint8Array) {
  await Promise.resolve();
  yield bytes;
}

function png(width: number, height: number) {
  return sharp({
    create: { width, height, channels: 3, background: "#3060c0" },
  })
    .png()
    .toBuffer();
}

const exists = (path: string) =>
  access(path).then(
    () => true,
    () => false,
  );

describe("ThumbnailService", () => {
  const { getContainer, nukeAppState } = useTestDependencies();

  afterEach(() => {
    nukeAppState();
    vi.mocked(writeThumbnail).mockClear();
  });

  async function store(name: string, bytes: Uint8Array) {
    const { upload, message } = getContainer().cradle;
    const files = (
      await upload.stage([{ name, chunks: chunks(bytes) }])
    )._unsafeUnwrap();
    const [file] = message.append({
      author: "user",
      level: "normal",
      text: "",
      files,
    }).files;
    if (file === undefined) throw new Error("not stored");
    return file;
  }

  it("makes the thumbnail and stores the size at upload", async () => {
    const { thumbnail, message } = getContainer().cradle;

    const file = await store("photo.png", await png(1280, 960));

    expect(file).toMatchObject({ width: 1280, height: 960 });
    expect(message.findAttachment(file.id)).toMatchObject({
      width: 1280,
      height: 960,
    });
    expect(await exists(thumbnail.path(file.id))).toBe(true);
  });

  it("makes no thumbnail for a file that is not an image", async () => {
    const file = await store("notes.txt", new TextEncoder().encode("hi"));

    expect(file).toMatchObject({ width: null, height: null });
    expect(writeThumbnail).not.toHaveBeenCalled();
  });

  it("stores nothing when the image does not decode", async () => {
    const { thumbnail, message, upload } = getContainer().cradle;
    const broken = Uint8Array.from([
      0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0,
    ]);

    const warn = vi
      .spyOn(getContainer().cradle.logger, "warn")
      .mockImplementation(() => undefined);

    try {
      const file = await store("broken.png", broken);

      expect(file).toMatchObject({ mediaType: "image/png", width: null });
      expect(await exists(thumbnail.path(file.id))).toBe(false);
      expect(warn).toHaveBeenCalledWith(
        expect.objectContaining({ attachmentId: file.id }),
        "Could not make a thumbnail",
      );
      const stored = message.findAttachment(file.id);
      if (stored === undefined) throw new Error("not stored");
      await expect(
        thumbnail.ensure(stored, upload.filePath(stored)),
      ).resolves.toBeUndefined();
      expect(writeThumbnail).toHaveBeenCalledTimes(1);
    } finally {
      warn.mockRestore();
    }
  });

  it("makes the thumbnail of an older file on first request and records its size", async () => {
    const { thumbnail, message, upload } = getContainer().cradle;
    const file = await store("old.png", await png(300, 200));
    await rm(thumbnail.path(file.id));
    getContainer()
      .cradle.database.$client.prepare(
        "UPDATE attachment SET width = NULL, height = NULL WHERE id = ?",
      )
      .run(file.id);
    const stored = message.findAttachment(file.id);
    if (stored === undefined) throw new Error("not stored");
    expect(stored.width).toBeNull();

    const path = await thumbnail.ensure(stored, upload.filePath(stored));

    expect(path).toBe(thumbnail.path(file.id));
    expect(await exists(thumbnail.path(file.id))).toBe(true);
    expect(message.findAttachment(file.id)).toMatchObject({
      width: 300,
      height: 200,
    });
  });

  it("makes each thumbnail once under concurrent requests", async () => {
    const { thumbnail, message, upload } = getContainer().cradle;
    const file = await store("shared.png", await png(900, 600));
    await rm(thumbnail.path(file.id));
    vi.mocked(writeThumbnail).mockClear();
    const stored = message.findAttachment(file.id);
    if (stored === undefined) throw new Error("not stored");

    const paths = await Promise.all([
      thumbnail.ensure(stored, upload.filePath(stored)),
      thumbnail.ensure(stored, upload.filePath(stored)),
      thumbnail.ensure(stored, upload.filePath(stored)),
    ]);

    expect(new Set(paths)).toEqual(new Set([thumbnail.path(file.id)]));
    expect(writeThumbnail).toHaveBeenCalledTimes(1);
  });

  it("removes the thumbnail with a discarded file", async () => {
    const { thumbnail, upload } = getContainer().cradle;
    const [file] = (
      await upload.stage([
        { name: "draft.png", chunks: chunks(await png(64, 64)) },
      ])
    )._unsafeUnwrap();
    if (file === undefined) throw new Error("not staged");
    expect(await exists(thumbnail.path(file.id))).toBe(true);

    await upload.discard([file]);

    expect(await exists(thumbnail.path(file.id))).toBe(false);
  });
});
