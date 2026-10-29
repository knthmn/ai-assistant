import {
  clearNativeNotifications,
  isNativeApp,
  nativeNotificationPermission,
  subscribeNativeDevice,
  unsubscribeNativeDevice,
} from "@/lib/nativeApp";
import { client } from "@/lib/orpc";

export type PushSupport =
  | "supported"
  | "native"
  | "needsHomeScreen"
  | "unsupported";

export function pushSupport(): PushSupport {
  if (isNativeApp()) return "native";
  const ios =
    /iPad|iPhone|iPod/.test(navigator.userAgent) ||
    (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);
  const standalone = window.matchMedia("(display-mode: standalone)").matches;
  if (ios && !standalone) return "needsHomeScreen";
  return "serviceWorker" in navigator && "PushManager" in window
    ? "supported"
    : "unsupported";
}

export function notificationPermission(): NotificationPermission {
  if (isNativeApp()) return nativeNotificationPermission();
  return Notification.permission;
}

export async function registerServiceWorker(): Promise<ServiceWorkerRegistration> {
  return navigator.serviceWorker.register("/sw.js");
}

export async function subscribeThisDevice(locale: string) {
  if (isNativeApp()) return subscribeNativeDevice(locale);
  const permission = await Notification.requestPermission();
  if (permission !== "granted")
    throw new Error("NOTIFICATION_PERMISSION_DENIED");
  const [registration, { publicKey }] = await Promise.all([
    registerServiceWorker(),
    client.push.vapidKey(),
  ]);
  const existing = await registration.pushManager.getSubscription();
  if (existing !== null && !sameKey(existing, publicKey)) {
    await existing.unsubscribe();
  }
  const subscription =
    existing !== null && sameKey(existing, publicKey)
      ? existing
      : await registration.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: publicKey,
        });
  const json = subscription.toJSON();
  const p256dh = json.keys?.["p256dh"];
  const auth = json.keys?.["auth"];
  if (
    json.endpoint === undefined ||
    p256dh === undefined ||
    auth === undefined
  ) {
    throw new Error("INVALID_PUSH_SUBSCRIPTION");
  }
  return client.push.subscribe({
    endpoint: json.endpoint,
    keys: { p256dh, auth },
    locale,
  });
}

export async function unsubscribeThisDevice(): Promise<void> {
  if (isNativeApp()) return unsubscribeNativeDevice();
  const registration = await navigator.serviceWorker.getRegistration();
  const subscription = await registration?.pushManager.getSubscription();
  await subscription?.unsubscribe();
}

export async function clearShownNotifications(): Promise<void> {
  if (isNativeApp()) return clearNativeNotifications();
  const registration = await navigator.serviceWorker.getRegistration();
  const notifications = await registration?.getNotifications();
  notifications?.forEach((notification) => {
    notification.close();
  });
}

function sameKey(subscription: PushSubscription, publicKey: string): boolean {
  const key = subscription.options.applicationServerKey;
  if (key === null) return false;
  return base64Url(new Uint8Array(key)) === publicKey.replace(/=+$/, "");
}

function base64Url(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary)
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
}
