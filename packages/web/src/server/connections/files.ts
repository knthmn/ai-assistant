import { randomUUID } from "node:crypto";
import { constants } from "node:fs";
import { open, type FileHandle } from "node:fs/promises";
import { basename, join } from "node:path";

import { WORKSPACE_VM_DIR } from "@/server/sandbox/vmPaths";

import {
  ClientError,
  maxAttachmentBytes,
  type FileData,
} from "./clients/contracts";

const directory =
  constants.O_DIRECTORY | constants.O_RDONLY | constants.O_NOFOLLOW;
async function openWorkspaceFile(
  root: string,
  parts: string[],
): Promise<FileHandle> {
  const dir = await open(root, directory);
  try {
    const [first, ...rest] = parts;
    if (!first) throw new ClientError("Choose a file in /workspace.");
    const path = `/proc/self/fd/${String(dir.fd)}/${first}`;
    if (rest.length) return await openWorkspaceFile(path, rest);
    return await open(
      path,
      constants.O_NOFOLLOW | constants.O_RDONLY | constants.O_NONBLOCK,
    );
  } finally {
    await dir.close();
  }
}
export async function readAttachments(root: string, paths: string[]) {
  const files: FileData[] = [];
  let total = 0;
  for (const path of paths) {
    const parts = path.slice(WORKSPACE_VM_DIR.length + 1).split("/");
    if (
      !path.startsWith(`${WORKSPACE_VM_DIR}/`) ||
      parts.some((p) => !p || p === "." || p === "..")
    )
      throw new ClientError(
        "Use absolute file paths under /workspace, without .. or links.",
      );
    try {
      const file = await openWorkspaceFile(root, parts);
      try {
        const info = await file.stat();
        if (!info.isFile() || info.nlink !== 1)
          throw new ClientError("Use regular files without links.");
        total += info.size;
        if (total > maxAttachmentBytes)
          throw new ClientError(
            "Attachments exceed the combined 24 MiB limit.",
          );
        const data = Buffer.alloc(info.size);
        let offset = 0;
        while (offset < data.length) {
          const { bytesRead } = await file.read(
            data,
            offset,
            data.length - offset,
          );
          if (!bytesRead) break;
          offset += bytesRead;
        }
        const after = await file.stat();
        if (
          offset !== data.length ||
          after.size !== info.size ||
          after.ctimeMs !== info.ctimeMs
        )
          throw new ClientError(
            "A file changed during reading. Check the files and try again.",
          );
        files.push({ name: basename(path), data });
      } finally {
        await file.close();
      }
    } catch (error) {
      if (error instanceof ClientError) throw error;
      throw new ClientError(
        `Cannot read attachment ${String(files.length + 1)}. Check its path, permissions and links.`,
      );
    }
  }
  return files;
}
export async function saveAttachment(
  root: string,
  file: FileData,
  source: "mail" | "drive" = "mail",
) {
  if (file.data.byteLength > maxAttachmentBytes)
    throw new ClientError("Attachment exceeds the 24 MiB limit.");
  const safe =
    basename(file.name)
      .replaceAll(/[^a-zA-Z0-9_.-]/gu, "_")
      .slice(0, 120) || "attachment";
  const name = `${source}-${randomUUID()}-${safe}`;
  try {
    const handle = await open(join(root, name), "wx", 0o600);
    try {
      await handle.writeFile(file.data);
    } finally {
      await handle.close();
    }
  } catch {
    throw new ClientError(
      "Cannot save the attachment. Check workspace permissions and free space.",
    );
  }
  return { path: join(WORKSPACE_VM_DIR, name), size: file.data.byteLength };
}
