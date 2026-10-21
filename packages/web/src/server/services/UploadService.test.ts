import { readdir, readFile, stat } from "node:fs/promises";

import { describe, expect, it } from "vite-plus/test";

import { FILE_MAX_BYTES } from "@/definitions/attachment.defn";
import { useTestDependencies } from "@/server/testUtils";

async function* chunks(...parts: Uint8Array[]) {
  for (const part of parts) {
    await Promise.resolve();
    yield part;
  }
}

const encode = (text: string) => new TextEncoder().encode(text);

describe("UploadService", () => {
  const { getContainer } = useTestDependencies();

  it("writes each file under its id with a safe name", async () => {
    const { upload, paths } = getContainer().cradle;

    const [file] = (
      await upload.stage([
        { name: "../notes.txt", chunks: chunks(encode("Hel"), encode("lo")) },
      ])
    )._unsafeUnwrap();
    if (file === undefined) throw new Error("not staged");

    expect(file).toMatchObject({
      name: "notes.txt",
      size: 5,
      mediaType: "text/plain",
    });
    expect(upload.filePath(file).startsWith(paths.uploads)).toBe(true);
    await expect(readFile(upload.filePath(file), "utf8")).resolves.toBe(
      "Hello",
    );
    expect((await stat(upload.filePath(file))).mode & 0o777).toBe(0o600);
  });

  it("detects an image across chunk borders", async () => {
    const { upload } = getContainer().cradle;

    const [file] = (
      await upload.stage([
        {
          name: "photo",
          type: "application/octet-stream",
          chunks: chunks(
            Uint8Array.from([0x89, 0x50]),
            Uint8Array.from([0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0]),
          ),
        },
      ])
    )._unsafeUnwrap();

    expect(file?.mediaType).toBe("image/png");
  });

  it("rejects a file above the limit and removes everything it wrote", async () => {
    const { upload, paths } = getContainer().cradle;
    const before = await readdir(paths.uploads);
    const big = new Uint8Array(FILE_MAX_BYTES / 2 + 1);

    const result = await upload.stage([
      { name: "small.txt", chunks: chunks(encode("ok")) },
      { name: "big.bin", chunks: chunks(big, big) },
    ]);

    expect(result._unsafeUnwrapErr()).toEqual({
      type: "FILE_TOO_LARGE",
      data: { name: "big.bin" },
    });

    expect(await readdir(paths.uploads)).toEqual(before);
  });

  it("removes discarded files", async () => {
    const { upload } = getContainer().cradle;
    const [file] = (
      await upload.stage([{ name: "a.txt", chunks: chunks(encode("a")) }])
    )._unsafeUnwrap();
    if (file === undefined) throw new Error("not staged");

    await upload.discard([file]);

    await expect(stat(upload.filePath(file))).rejects.toThrow();
  });
});
