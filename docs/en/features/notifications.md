---
title: Notifications
description: When the app sends push notifications, how message levels change them, and how to turn them on per device.
order: 4
---

# Notifications

The app sends a Web Push notification for each new assistant message while the chat is not open on any device. The chat counts as open while a signed-in browser shows the chat page. A hidden tab, another page of the app or a closed app does not count.

## How to use it

Turn notifications on per device in Settings > General. Each device chooses whether its notifications show the message text or only "New message". Settings can send a test notification. A tap on a notification opens the chat at that message, in the [thread](threads.md) where the message is now.

On iPhone and iPad, notifications work only in the Home Screen app (iOS 16.4 or later). Open the app in Safari, use Share, then Add to Home Screen. Open the app from the Home Screen and sign in again. Desktop browsers and Android work from a normal tab. Web Push needs the HTTPS origin in `ORIGIN`. `localhost` works for development.

## How it works

Attention messages send a high-priority notification. Normal messages send a normal-priority notification that asks the browser to stay silent. Some browsers and systems still play a sound or vibrate.

A device belongs to its sign-in. Signing out, or {{auth.sessionLifetime}} without opening the app, turns its notifications off.

The server makes its VAPID key pair at the first start and keeps it in `persist/config/push.json`. Back it up with the rest of `persist/`. With a new key pair, every device must turn notifications on again.

The server sends each notification once. If the push service does not accept it, the message is still in the chat. A device that the push service reports as gone is removed.

## Security

### What it protects against

- The push service of the browser vendor reading your messages. Payloads are encrypted for the device.
- Message text on a lock screen. A device shows only "New message" until you turn on the text.
- Notifications on a device after you sign out or revoke the sessions. The device belongs to its sign-in.

### What it does not protect against

- A notification that does not arrive. The server does not retry, and silent delivery depends on the browser and the system.
- A missed notification while the chat is open on another device, or while a phone keeps a frozen chat page open for a short time.
- A signed-in session that registers a push address that is not a real push service. The server sends to the address that the device gives.
