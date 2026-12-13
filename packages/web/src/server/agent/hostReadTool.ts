import { constants } from "node:fs";
import {
  type FileHandle,
  lstat,
  open,
  readlink,
  realpath,
} from "node:fs/promises";
import { posix } from "node:path";
import { fileURLToPath } from "node:url";

import type { Context } from "@earendil-works/chord/context";
import type {
  ToolExecutionApi,
  ToolRegistration,
} from "@earendil-works/pi-durable";
import {
  type BinaryReader,
  err,
  type ExecutionEnv,
  FileError,
  type FileInfo,
  type LineScan,
  LineScanner,
  ok,
  type Result,
} from "@earendil-works/pi-durable/env";

import { ASSISTANT_EXTENSION_NAME } from "@/server/agent/assistantExtension";
import { HOME_VM_DIR } from "@/server/sandbox/vmPaths";

type HostFolder = { vmDir: string; hostDir: string };

type HostFile = { vmPath: string; hostPath: string; folder: HostFolder };

const OPEN_FLAGS =
  constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK;
const READ_CHUNK_BYTES = 64 * 1024;

export function createHostReadTool<T extends ToolRegistration>(
  read: T,
  deps: {
    folders: readonly HostFolder[];
    useHost: (api: ToolExecutionApi, context: Context) => Promise<boolean>;
  },
): T {
  if (process.platform !== "linux") return read;
  return {
    ...read,
    async execute(args, api, context) {
      const env = api.env;
      if (env === undefined || !(await deps.useHost(api, context))) {
        return read.execute(args, api, context);
      }
      return read.execute(
        args,
        { ...api, env: hostRoutedEnv(env, deps.folders) },
        context,
      );
    },
  };
}

export async function isMainAgentCall(
  api: Pick<ToolExecutionApi, "agent">,
  context: Context,
): Promise<boolean> {
  const agent = await api.agent(context);
  return agent.extensions.some(
    (extension) => extension.name === ASSISTANT_EXTENSION_NAME,
  );
}

function hostRoutedEnv(
  base: ExecutionEnv,
  folders: readonly HostFolder[],
): ExecutionEnv {
  const hostFile = (path: string): HostFile | undefined => {
    const vmPath = resolveVmPath(base.cwd, path);
    if (vmPath === undefined) return undefined;
    for (const folder of folders) {
      if (vmPath === folder.vmDir || vmPath.startsWith(`${folder.vmDir}/`)) {
        const relative = vmPath.slice(folder.vmDir.length);
        return { vmPath, hostPath: `${folder.hostDir}${relative}`, folder };
      }
    }
    return undefined;
  };

  const overrides: Partial<ExecutionEnv> = {
    absolutePath(path, context) {
      const file = hostFile(path);
      if (file === undefined) return base.absolutePath(path, context);
      return Promise.resolve(ok(file.vmPath));
    },
    async exists(path, context) {
      const file = hostFile(path);
      if (file === undefined) return base.exists(path, context);
      const opened = await openHostFile(file);
      if (opened.ok) {
        await opened.value.close();
        return ok(true);
      }
      if (opened.error.code === "not_found") return ok(false);
      if (opened.error.code === "is_directory") return ok(true);
      return err(opened.error);
    },
    async openBinaryReader(path, options, context) {
      const file = hostFile(path);
      if (file === undefined) {
        return base.openBinaryReader(path, options, context);
      }
      const opened = await openHostFile(file);
      if (!opened.ok) return err(opened.error);
      const reader: BinaryReader = new HostBinaryReader(
        opened.value,
        file.vmPath,
      );
      return ok(reader);
    },
  };

  return new Proxy(base, {
    get(target, property, receiver) {
      if (Object.hasOwn(overrides, property)) {
        return overrides[property as keyof typeof overrides];
      }
      return Reflect.get(target, property, receiver) as unknown;
    },
  });
}

function resolveVmPath(cwd: string, path: string): string | undefined {
  if (path.includes("\0")) return undefined;
  let normalized = path;
  if (normalized === "~") normalized = HOME_VM_DIR;
  else if (normalized.startsWith("~/")) {
    normalized = posix.join(HOME_VM_DIR, normalized.slice(2));
  } else if (normalized.startsWith("file://")) {
    try {
      normalized = fileURLToPath(normalized, { windows: false });
    } catch {
      return undefined;
    }
  }
  return posix.resolve(cwd, normalized);
}

function notFound(vmPath: string): FileError {
  return new FileError(
    "not_found",
    `ENOENT: no such file or directory, open '${vmPath}'`,
    vmPath,
  );
}

const HOST_ERRORS: Record<
  string,
  { code: FileError["code"]; text: string; syscall: string }
> = {
  ENOENT: {
    code: "not_found",
    text: "no such file or directory",
    syscall: "open",
  },
  EACCES: {
    code: "permission_denied",
    text: "permission denied",
    syscall: "open",
  },
  EPERM: {
    code: "permission_denied",
    text: "operation not permitted",
    syscall: "open",
  },
  ENOTDIR: { code: "not_directory", text: "not a directory", syscall: "lstat" },
  EISDIR: {
    code: "is_directory",
    text: "illegal operation on a directory",
    syscall: "read",
  },
  ELOOP: {
    code: "unknown",
    text: "too many symbolic links encountered",
    syscall: "open",
  },
};

function hostError(error: unknown, file: HostFile): FileError {
  const code =
    error instanceof Error && "code" in error ? String(error.code) : "";
  const known = HOST_ERRORS[code];
  if (known === undefined) {
    return new FileError(
      "unknown",
      `Could not read '${file.vmPath}'`,
      file.vmPath,
    );
  }
  return new FileError(
    known.code,
    `${code}: ${known.text}, ${known.syscall} '${file.vmPath}'`,
    file.vmPath,
  );
}

type Resolved =
  | { kind: "inside"; path: string }
  | { kind: "outside" }
  | { kind: "error"; error: unknown };

const LINKS_FOLLOWED_MAX = 40;

function errno(code: string): Error {
  return Object.assign(new Error(code), { code });
}

async function resolveInside(
  root: string,
  relative: string,
): Promise<Resolved> {
  let current = root;
  const pending = relative.split("/").filter((part) => part !== "");
  let links = 0;
  while (pending.length > 0) {
    const part = pending.shift() ?? "";
    if (part === "" || part === ".") continue;
    const next =
      part === ".." ? posix.dirname(current) : posix.join(current, part);
    if (!inside(root, next)) return { kind: "outside" };
    let target: string | undefined;
    try {
      const info = await lstat(next);
      if (info.isSymbolicLink()) target = await readlink(next);
      else if (!info.isDirectory() && pending.length > 0) {
        return { kind: "error", error: errno("ENOTDIR") };
      }
    } catch (error) {
      return { kind: "error", error };
    }
    if (target === undefined) {
      current = next;
      continue;
    }
    links++;
    if (links > LINKS_FOLLOWED_MAX) {
      return { kind: "error", error: errno("ELOOP") };
    }
    if (posix.isAbsolute(target)) {
      const absolute = posix.normalize(target);
      if (!inside(root, absolute)) return { kind: "outside" };
      pending.unshift(...posix.relative(root, absolute).split("/"));
      current = root;
    } else {
      pending.unshift(...target.split("/"));
    }
  }
  return { kind: "inside", path: current };
}

function inside(root: string, path: string): boolean {
  return path === root || path.startsWith(`${root}/`);
}

async function openHostFile(
  file: HostFile,
): Promise<Result<FileHandle, FileError>> {
  let root: string;
  try {
    root = await realpath(file.folder.hostDir);
  } catch (error) {
    return err(hostError(error, file));
  }
  const resolved = await resolveInside(
    root,
    file.hostPath.slice(file.folder.hostDir.length),
  );
  if (resolved.kind === "outside") return err(notFound(file.vmPath));
  if (resolved.kind === "error") return err(hostError(resolved.error, file));
  const real = resolved.path;
  let handle: FileHandle;
  try {
    handle = await open(real, OPEN_FLAGS);
  } catch (error) {
    return err(hostError(error, file));
  }
  try {
    if (!(await openedInside(handle, root))) {
      await handle.close();
      return err(notFound(file.vmPath));
    }
    const info = await handle.stat();
    if (info.isDirectory()) {
      await handle.close();
      return err(
        new FileError(
          "is_directory",
          "EISDIR: illegal operation on a directory, read",
          file.vmPath,
        ),
      );
    }
    if (!info.isFile()) {
      await handle.close();
      return err(
        new FileError("invalid", "Unsupported file type", file.vmPath),
      );
    }
    return ok(handle);
  } catch (error) {
    await handle.close().catch(() => undefined);
    return err(hostError(error, file));
  }
}

async function openedInside(
  handle: FileHandle,
  root: string,
): Promise<boolean> {
  try {
    return inside(root, await readlink(`/proc/self/fd/${String(handle.fd)}`));
  } catch {
    return false;
  }
}

class HostBinaryReader implements BinaryReader {
  #closed = false;

  constructor(
    private readonly handle: FileHandle,
    private readonly path: string,
  ) {}

  async info(context: Context): Promise<Result<FileInfo, FileError>> {
    const failed = this.#check(context);
    if (failed !== undefined) return failed;
    try {
      const info = await this.handle.stat();
      return ok({
        name: posix.basename(this.path),
        path: this.path,
        kind: "file",
        size: info.size,
        mtimeMs: info.mtimeMs,
      });
    } catch (error) {
      return err(this.#error(error));
    }
  }

  async read(
    offset: number,
    length: number,
    context: Context,
  ): Promise<Result<Uint8Array, FileError>> {
    const failed = this.#check(context);
    if (failed !== undefined) return failed;
    if (
      !Number.isSafeInteger(offset) ||
      offset < 0 ||
      !Number.isSafeInteger(length) ||
      length < 0
    ) {
      return err(
        new FileError(
          "invalid",
          "Offset and length must be non-negative safe integers",
          this.path,
        ),
      );
    }
    try {
      const bytes = new Uint8Array(length);
      let total = 0;
      while (total < length) {
        const { bytesRead } = await this.handle.read(
          bytes,
          total,
          length - total,
          offset + total,
        );
        if (bytesRead === 0) break;
        total += bytesRead;
      }
      return ok(total === length ? bytes : bytes.subarray(0, total));
    } catch (error) {
      return err(this.#error(error));
    }
  }

  async scanLines(
    options: { startLine: number; endLine?: number },
    context: Context,
  ): Promise<Result<LineScan, FileError>> {
    const failed = this.#check(context);
    if (failed !== undefined) return failed;
    let scanner: LineScanner;
    try {
      scanner = new LineScanner(options.startLine, options.endLine);
    } catch {
      return err(new FileError("invalid", "Invalid line range", this.path));
    }
    const chunk = new Uint8Array(READ_CHUNK_BYTES);
    try {
      for (let position = 0; ;) {
        const { bytesRead } = await this.handle.read(
          chunk,
          0,
          chunk.length,
          position,
        );
        if (bytesRead === 0) return ok(scanner.finish());
        scanner.push(chunk.subarray(0, bytesRead));
        position += bytesRead;
      }
    } catch (error) {
      return err(this.#error(error));
    }
  }

  async close(): Promise<void> {
    if (this.#closed) return;
    this.#closed = true;
    await this.handle.close().catch(() => undefined);
  }

  #check(context: Context): Result<never, FileError> | undefined {
    if (context.abortSignal?.aborted === true) {
      return err(new FileError("aborted", "aborted", this.path));
    }
    if (this.#closed) {
      return err(
        new FileError("invalid", "Binary reader is closed", this.path),
      );
    }
    return undefined;
  }

  #error(error: unknown): FileError {
    return new FileError(
      "unknown",
      error instanceof Error ? error.message : String(error),
      this.path,
    );
  }
}
