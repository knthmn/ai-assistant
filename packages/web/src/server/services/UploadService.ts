import { mkdir, open, rm } from "node:fs/promises";
import { join } from "node:path";

import { err, ok, type Result } from "neverthrow";
import { v7 } from "uuid";

import { FILE_MAX_BYTES } from "@/definitions/attachment.defn";
import type { Cradle } from "@/server/cradle";
import { formatSize } from "@/server/uploads/formatSize";
import { detectMediaType, SNIFF_BYTES } from "@/server/uploads/mediaType";
import { safeFileName } from "@/server/uploads/safeFileName";

export type UploadSource = {
  name: string;
  type?: string | undefined;
  chunks: AsyncIterable<Uint8Array>;
};

export type StagedFile = {
  id: string;
  name: string;
  mediaType: string;
  size: number;
};

export type UploadError = { type: "FILE_TOO_LARGE"; data: { name: string } };

class FileTooLargeError extends Error {
  constructor(readonly fileName: string) {
    super(
      `${fileName} is larger than the limit of ${formatSize(FILE_MAX_BYTES)}`,
    );
    this.name = "FileTooLargeError";
  }
}

export class UploadService {
  constructor(private deps: Pick<Cradle, "paths">) {}

  public async stage(
    sources: readonly UploadSource[],
  ): Promise<Result<StagedFile[], UploadError>> {
    const staged: StagedFile[] = [];
    try {
      for (const source of sources) {
        staged.push(await this.#write(source));
      }
    } catch (error) {
      await this.discard(staged);
      if (error instanceof FileTooLargeError) {
        return err({ type: "FILE_TOO_LARGE", data: { name: error.fileName } });
      }
      throw error;
    }
    return ok(staged);
  }

  public async discard(files: readonly Pick<StagedFile, "id">[]) {
    await Promise.all(
      files.map((file) =>
        rm(this.#directory(file.id), { recursive: true, force: true }),
      ),
    );
  }

  public filePath(file: Pick<StagedFile, "id" | "name">): string {
    return join(this.#directory(file.id), file.name);
  }

  #directory(id: string): string {
    return join(this.deps.paths.uploads, id);
  }

  async #write(source: UploadSource): Promise<StagedFile> {
    const file = { id: v7(), name: safeFileName(source.name) };
    await mkdir(this.#directory(file.id), { recursive: true, mode: 0o700 });
    try {
      const handle = await open(this.filePath(file), "wx", 0o600);
      const head = new Uint8Array(SNIFF_BYTES);
      let headLength = 0;
      let size = 0;
      try {
        for await (const chunk of source.chunks) {
          size += chunk.byteLength;
          if (size > FILE_MAX_BYTES) {
            throw new FileTooLargeError(file.name);
          }
          if (headLength < SNIFF_BYTES) {
            const part = chunk.subarray(0, SNIFF_BYTES - headLength);
            head.set(part, headLength);
            headLength += part.byteLength;
          }
          let written = 0;
          while (written < chunk.byteLength) {
            const { bytesWritten } = await handle.write(chunk, written);
            written += bytesWritten;
          }
        }
      } finally {
        await handle.close();
      }
      return {
        ...file,
        size,
        mediaType: detectMediaType({
          head: head.subarray(0, headLength),
          name: file.name,
          declaredType: source.type,
        }),
      };
    } catch (error) {
      await rm(this.#directory(file.id), { recursive: true, force: true });
      throw error;
    }
  }
}
