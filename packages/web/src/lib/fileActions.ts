import { isNativeApp } from "@/lib/nativeApp";

const SHARE_CACHE_DIR = "share";

export interface SharedFile {
  url: string;
  name: string;
  mediaType: string;
}

export function canShareFile(file: Omit<SharedFile, "url">): boolean {
  if (isNativeApp()) return true;
  if (typeof navigator.share !== "function") return false;
  if (typeof navigator.canShare !== "function") return false;
  try {
    return navigator.canShare({
      files: [new File([], file.name, { type: file.mediaType })],
    });
  } catch {
    return false;
  }
}

export function isShareCancel(error: unknown): boolean {
  if (error instanceof DOMException && error.name === "AbortError") {
    return true;
  }
  return error instanceof Error && /cancel/i.test(error.message);
}

const NATIVE_CHUNK_BYTES = 512 * 1024;

async function fetchFile(url: string, signal?: AbortSignal): Promise<Response> {
  const response = await fetch(url, {
    credentials: "same-origin",
    signal: signal ?? null,
  });
  if (!response.ok) {
    throw new Error(`Could not load the file (${String(response.status)})`);
  }
  return response;
}

async function fetchBlob(url: string, signal?: AbortSignal): Promise<Blob> {
  return (await fetchFile(url, signal)).blob();
}

function base64Of(bytes: Uint8Array<ArrayBuffer>): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => {
      reject(reader.error ?? new Error("Could not read the file"));
    };
    reader.onload = () => {
      const result = reader.result;
      if (typeof result === "string") {
        resolve(result.slice(result.indexOf(",") + 1));
      } else {
        reject(new Error("Could not read the file"));
      }
    };
    reader.readAsDataURL(new Blob([bytes]));
  });
}

async function* chunksOf(
  body: ReadableStream<Uint8Array>,
  size: number,
): AsyncGenerator<Uint8Array<ArrayBuffer>> {
  const reader = body.getReader();
  let buffer = new Uint8Array(size);
  let filled = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    let offset = 0;
    while (offset < value.length) {
      const count = Math.min(size - filled, value.length - offset);
      buffer.set(value.subarray(offset, offset + count), filled);
      filled += count;
      offset += count;
      if (filled === size) {
        yield buffer;
        buffer = new Uint8Array(size);
        filled = 0;
      }
    }
  }
  if (filled > 0) yield buffer.slice(0, filled);
}

async function shareNative(file: SharedFile): Promise<void> {
  const [{ Directory, Filesystem }, { Share }] = await Promise.all([
    import("@capacitor/filesystem"),
    import("@capacitor/share"),
  ]);
  await Filesystem.rmdir({
    path: SHARE_CACHE_DIR,
    directory: Directory.Cache,
    recursive: true,
  }).catch(() => undefined);
  const path = `${SHARE_CACHE_DIR}/${file.name}`;
  const response = await fetchFile(file.url);
  const { uri } = await Filesystem.writeFile({
    path,
    data: "",
    directory: Directory.Cache,
    recursive: true,
  });
  if (response.body !== null) {
    for await (const chunk of chunksOf(response.body, NATIVE_CHUNK_BYTES)) {
      await Filesystem.appendFile({
        path,
        data: await base64Of(chunk),
        directory: Directory.Cache,
      });
    }
  }
  await Share.share({ files: [uri] });
}

export async function loadShareFile(
  file: SharedFile,
  signal?: AbortSignal,
): Promise<File> {
  const blob = await fetchBlob(file.url, signal);
  return new File([blob], file.name, { type: blob.type || file.mediaType });
}

export async function shareLoadedFile(file: File): Promise<void> {
  await navigator.share({ files: [file] });
}

export async function shareFile(file: SharedFile): Promise<void> {
  if (isNativeApp()) {
    await shareNative(file);
    return;
  }
  await shareLoadedFile(await loadShareFile(file));
}

export function canShareText(): boolean {
  return isNativeApp() || typeof navigator.share === "function";
}

export async function shareText(text: string): Promise<void> {
  if (isNativeApp()) {
    const { Share } = await import("@capacitor/share");
    await Share.share({ text });
    return;
  }
  await navigator.share({ text });
}

export function isUserActivationError(error: unknown): boolean {
  return error instanceof DOMException && error.name === "NotAllowedError";
}

export function canCopyImage(): boolean {
  return (
    typeof ClipboardItem !== "undefined" &&
    typeof navigator.clipboard?.write === "function"
  );
}

async function pngOf(blob: Blob): Promise<Blob> {
  if (blob.type === "image/png") return blob;
  const bitmap = await createImageBitmap(blob);
  const canvas = document.createElement("canvas");
  canvas.width = bitmap.width;
  canvas.height = bitmap.height;
  const context = canvas.getContext("2d");
  if (context === null) throw new Error("No canvas context");
  context.drawImage(bitmap, 0, 0);
  bitmap.close();
  return new Promise((resolve, reject) => {
    canvas.toBlob((png) => {
      if (png === null) reject(new Error("Could not convert the image"));
      else resolve(png);
    }, "image/png");
  });
}

export async function copyImage(url: string): Promise<void> {
  const png = fetchBlob(url).then(pngOf);
  png.catch(() => undefined);
  await navigator.clipboard.write([new ClipboardItem({ "image/png": png })]);
}
