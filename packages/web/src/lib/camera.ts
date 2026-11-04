import { Capacitor, registerPlugin } from "@capacitor/core";

const CAMERA_DENIED_CODE = "OS-PLUG-CAMR-0003";
const CAMERA_CANCELED_CODE = "OS-PLUG-CAMR-0006";

export class CameraDeniedError extends Error {
  constructor() {
    super("CAMERA_PERMISSION_DENIED");
  }
}

interface AppSettingsPlugin {
  open(): Promise<void>;
}

const AppSettings = registerPlugin<AppSettingsPlugin>("AppSettings");

function errorCode(error: unknown): unknown {
  return typeof error === "object" && error !== null && "code" in error
    ? error.code
    : undefined;
}

function pad(value: number): string {
  return String(value).padStart(2, "0");
}

export function photoName(date: Date): string {
  const day = `${String(date.getFullYear())}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
  const time = `${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`;
  return `photo-${day}-${time}.jpg`;
}

export function isNativeCameraAvailable(): boolean {
  return Capacitor.isPluginAvailable("Camera");
}

export async function takeNativePhoto(): Promise<File | undefined> {
  const { Camera } = await import("@capacitor/camera");
  let result: { uri?: string | undefined; webPath?: string | undefined };
  try {
    result = await Camera.takePhoto({ quality: 90, correctOrientation: true });
  } catch (error) {
    const code = errorCode(error);
    if (code === CAMERA_CANCELED_CODE) return undefined;
    if (code === CAMERA_DENIED_CODE) throw new CameraDeniedError();
    throw error;
  }
  try {
    if (result.webPath === undefined) {
      throw new Error("The camera returned no photo");
    }
    const response = await fetch(result.webPath);
    if (!response.ok) throw new Error("Could not read the photo");
    const blob = await response.blob();
    return new File([blob], photoName(new Date(Date.now())), {
      type: "image/jpeg",
    });
  } finally {
    if (result.uri !== undefined) await deleteCachedPhoto(result.uri);
  }
}

async function deleteCachedPhoto(uri: string): Promise<void> {
  const { Filesystem } = await import("@capacitor/filesystem");
  await Filesystem.deleteFile({ path: uri }).catch(() => undefined);
}

export async function openNativeAppSettings(): Promise<void> {
  await AppSettings.open();
}
