import {
  Capacitor,
  type PluginListenerHandle,
  registerPlugin,
} from "@capacitor/core";
import { useSyncExternalStore } from "react";

import { FILE_MAX_BYTES } from "@/definitions/attachment.defn";
import { PUSH_CHANNELS } from "@/definitions/push.defn";
import { client } from "@/lib/orpc";

let permission: NotificationPermission = "default";

export interface ReceivedShare {
  text: string;
  files: File[];
  tooLarge: string[];
  overCount: number;
  unreadable: number;
}

type SharedFile =
  | { path: string; name: string; type: string; size: number }
  | { name: string; type: string; tooLarge: true };

interface NativeShare {
  id: string;
  text: string;
  files: SharedFile[];
  skipped: number;
  extra: number;
}

interface ShareTargetPlugin {
  takePending(): Promise<{ shares: NativeShare[] }>;
  release(options: { id: string }): Promise<void>;
  addListener(
    eventName: "shareReceived",
    listener: (share: NativeShare) => void,
  ): Promise<PluginListenerHandle>;
}

const ShareTarget = registerPlugin<ShareTargetPlugin>("ShareTarget");

interface WebAppPlugin {
  clearHttpCache(): Promise<void>;
}

const WebApp = registerPlugin<WebAppPlugin>("WebApp");

export async function clearNativeHttpCache(): Promise<void> {
  if (!isNativeApp() || !Capacitor.isPluginAvailable("WebApp")) return;
  await WebApp.clearHttpCache().catch(() => undefined);
}

export function isNativeApp(): boolean {
  return Capacitor.isNativePlatform();
}

function subscribeNever() {
  return () => undefined;
}

export function useIsNativeApp(): boolean {
  return useSyncExternalStore(subscribeNever, isNativeApp, () => false);
}

export function nativeNotificationPermission(): NotificationPermission {
  return permission;
}

export async function setupNativeApp(options: {
  channelNames: Record<keyof typeof PUSH_CHANNELS, string>;
  openUrl: (url: string) => void;
  shareStarting: () => void;
  receiveShare: (share: ReceivedShare) => void;
}): Promise<() => void> {
  const [{ PushNotifications }, { App }] = await Promise.all([
    import("@capacitor/push-notifications"),
    import("@capacitor/app"),
  ]);
  if (Capacitor.getPlatform() === "android") {
    await Promise.all([
      PushNotifications.createChannel({
        id: PUSH_CHANNELS.attention,
        name: options.channelNames.attention,
        importance: 4,
        visibility: 0,
      }),
      PushNotifications.createChannel({
        id: PUSH_CHANNELS.normal,
        name: options.channelNames.normal,
        importance: 2,
        visibility: 0,
      }),
    ]);
  }
  const handles: PluginListenerHandle[] = await Promise.all([
    PushNotifications.addListener(
      "pushNotificationActionPerformed",
      (action) => {
        const data: unknown = action.notification.data;
        const url =
          typeof data === "object" && data !== null && "url" in data
            ? data.url
            : undefined;
        if (typeof url === "string" && url.startsWith("/"))
          options.openUrl(url);
      },
    ),
    App.addListener("backButton", ({ canGoBack }) => {
      if (canGoBack) {
        window.history.back();
      } else {
        void App.minimizeApp();
      }
    }),
  ]);
  if (Capacitor.isPluginAvailable("ShareTarget")) {
    let received = Promise.resolve();
    const receive = (share: NativeShare) => {
      options.shareStarting();
      received = received
        .then(() => loadShare(share))
        .then(options.receiveShare)
        .catch(() => undefined);
    };
    handles.push(await ShareTarget.addListener("shareReceived", receive));
    const { shares } = await ShareTarget.takePending();
    for (const share of shares) receive(share);
  }
  return () => {
    for (const handle of handles) void handle.remove();
  };
}

async function loadShare(share: NativeShare): Promise<ReceivedShare> {
  const files: File[] = [];
  const tooLarge: string[] = [];
  let unreadable = share.skipped;
  try {
    for (const file of share.files) {
      if (!("path" in file) || file.size > FILE_MAX_BYTES) {
        tooLarge.push(file.name);
        continue;
      }
      try {
        const response = await fetch(Capacitor.convertFileSrc(file.path));
        if (!response.ok) throw new Error("Could not read the shared file");
        const blob = await response.blob();
        files.push(new File([blob], file.name, { type: file.type }));
      } catch {
        unreadable += 1;
      }
    }
  } finally {
    await ShareTarget.release({ id: share.id }).catch(() => undefined);
  }
  return {
    text: share.text,
    files,
    tooLarge,
    overCount: share.extra,
    unreadable,
  };
}

export async function subscribeNativeDevice(locale: string) {
  const { PushNotifications } = await import("@capacitor/push-notifications");
  const status = await PushNotifications.requestPermissions();
  permission =
    status.receive === "granted"
      ? "granted"
      : status.receive === "denied"
        ? "denied"
        : "default";
  if (status.receive !== "granted") {
    throw new Error("NOTIFICATION_PERMISSION_DENIED");
  }
  const registered = Promise.withResolvers<string>();
  const handles = await Promise.all([
    PushNotifications.addListener("registration", ({ value }) => {
      registered.resolve(value);
    }),
    PushNotifications.addListener("registrationError", ({ error }) => {
      registered.reject(new Error(error));
    }),
  ]);
  try {
    await PushNotifications.register();
    const token = await registered.promise;
    return await client.push.subscribeFcm({ token, locale });
  } finally {
    for (const handle of handles) void handle.remove();
  }
}

export async function unsubscribeNativeDevice(): Promise<void> {
  const { PushNotifications } = await import("@capacitor/push-notifications");
  await PushNotifications.unregister();
}

export async function clearNativeNotifications(): Promise<void> {
  const { PushNotifications } = await import("@capacitor/push-notifications");
  await PushNotifications.removeAllDeliveredNotifications();
}
