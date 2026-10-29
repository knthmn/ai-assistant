import { Capacitor } from "@capacitor/core";
import { useSyncExternalStore } from "react";

import { PUSH_CHANNELS } from "@/definitions/push.defn";
import { client } from "@/lib/orpc";

let permission: NotificationPermission = "default";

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
  const handles = await Promise.all([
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
  return () => {
    for (const handle of handles) void handle.remove();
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
