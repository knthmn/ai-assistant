import { posix } from "node:path";

import type { Context } from "@earendil-works/chord/context";
import type {
  BinaryReader,
  ExecutionEnv,
} from "@earendil-works/pi-durable/env";
import { err, ok, type Result } from "neverthrow";

import { FILE_MAX_BYTES } from "@/definitions/attachment.defn";
import type {
  StagedFile,
  UploadService,
} from "@/server/services/UploadService";
import { formatSize } from "@/server/uploads/formatSize";

const CHUNK_BYTES = 1024 * 1024;

export type EnvFileError = {
  type: "FILE_UNAVAILABLE";
  data: { message: string };
};

class EnvReadError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "EnvReadError";
  }
}

function unavailable(message: string): Result<never, EnvFileError> {
  return err({ type: "FILE_UNAVAILABLE", data: { message } });
}

export async function stageEnvFiles(
  upload: Pick<UploadService, "stage">,
  env: ExecutionEnv,
  paths: readonly string[],
  context: Context,
): Promise<Result<StagedFile[], EnvFileError>> {
  const readers: BinaryReader[] = [];
  try {
    const sources = [];
    for (const path of paths) {
      const opened = await env.openBinaryReader(path, undefined, context);
      if (!opened.ok) {
        return unavailable(`Could not open ${path}: ${opened.error.message}`);
      }
      readers.push(opened.value);
      const info = await opened.value.info(context);
      if (!info.ok) {
        return unavailable(`Could not read ${path}: ${info.error.message}`);
      }
      if (info.value.size > FILE_MAX_BYTES) {
        return unavailable(
          `${path} is ${formatSize(info.value.size)}, larger than the limit of ${formatSize(FILE_MAX_BYTES)}`,
        );
      }
      sources.push({
        name: posix.basename(path),
        chunks: readChunks(opened.value, path, context),
      });
    }
    const staged = await upload.stage(sources);
    if (staged.isErr()) {
      return unavailable(
        `${staged.error.data.name} is larger than the limit of ${formatSize(FILE_MAX_BYTES)}`,
      );
    }
    return ok(staged.value);
  } catch (error) {
    if (error instanceof EnvReadError) return unavailable(error.message);
    throw error;
  } finally {
    await Promise.all(readers.map((reader) => reader.close(context)));
  }
}

async function* readChunks(
  reader: BinaryReader,
  path: string,
  context: Context,
): AsyncGenerator<Uint8Array> {
  let offset = 0;
  for (;;) {
    const chunk = await reader.read(offset, CHUNK_BYTES, context);
    if (!chunk.ok) {
      throw new EnvReadError(`Could not read ${path}: ${chunk.error.message}`);
    }
    if (chunk.value.byteLength > 0) {
      yield chunk.value;
    }
    if (chunk.value.byteLength < CHUNK_BYTES) {
      return;
    }
    offset += chunk.value.byteLength;
  }
}
