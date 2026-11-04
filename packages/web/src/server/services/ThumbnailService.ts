import { access, rm } from "node:fs/promises";
import { join } from "node:path";

import { isInlineImage } from "@/definitions/attachment.defn";
import type { Cradle } from "@/server/cradle";
import type { StoredAttachment } from "@/server/services/MessageService";
import { type ImageSize, writeThumbnail } from "@/server/uploads/thumbnail";

export class ThumbnailService {
  #inFlight = new Map<string, Promise<ImageSize | undefined>>();
  #failed = new Set<string>();

  constructor(private deps: Pick<Cradle, "paths" | "logger" | "message">) {}

  public path(id: string): string {
    return join(this.deps.paths.thumbnails, `${id}.webp`);
  }

  public create(id: string, source: string): Promise<ImageSize | undefined> {
    if (this.#failed.has(id)) return Promise.resolve(undefined);
    let pending = this.#inFlight.get(id);
    if (pending === undefined) {
      pending = writeThumbnail(source, this.path(id))
        .catch((error: unknown) => {
          this.#failed.add(id);
          this.deps.logger.warn(
            { err: error, attachmentId: id },
            "Could not make a thumbnail",
          );
          return undefined;
        })
        .finally(() => {
          this.#inFlight.delete(id);
        });
      this.#inFlight.set(id, pending);
    }
    return pending;
  }

  public async ensure(
    attachment: StoredAttachment,
    source: string,
  ): Promise<string | undefined> {
    if (!isInlineImage(attachment.mediaType)) return undefined;
    const path = this.path(attachment.id);
    if (attachment.width !== null && (await exists(path))) return path;
    const size = await this.create(attachment.id, source);
    if (size === undefined) return undefined;
    if (attachment.width === null) {
      this.deps.message.setAttachmentSize(attachment.id, size);
    }
    return path;
  }

  public async remove(ids: readonly string[]): Promise<void> {
    for (const id of ids) this.#failed.delete(id);
    await Promise.all(ids.map((id) => rm(this.path(id), { force: true })));
  }
}

async function exists(path: string): Promise<boolean> {
  return access(path).then(
    () => true,
    () => false,
  );
}
