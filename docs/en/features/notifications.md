---
title: Notifications
description: When the app sends push notifications, how message levels change them, and how to turn them on per device.
order: 2
---

# Notifications

The app sends a Web Push notification for each new assistant message while the chat is not open on any device. The chat counts as open while a signed-in browser shows the chat page; a hidden tab, another page of the app or a closed app does not count.

Turn notifications on per device in Settings > General. Each device chooses whether its notifications show the message text or only "New message", and Settings can send a test notification. Attention messages send a high-priority notification. Normal messages send a normal-priority notification that asks the browser to stay silent; some browsers and systems still play a sound or vibrate. A tap on a notification opens the chat at that message.

A device belongs to its sign-in: signing out, or {{auth.sessionLifetime}} without opening the app, turns its notifications off. On iPhone and iPad, notifications work only in the Home Screen app (iOS 16.4 or later): open the app in Safari, use Share, then Add to Home Screen, open it from there and sign in again. Desktop browsers and Android work from a normal tab. Web Push needs the HTTPS origin in `ORIGIN`; `localhost` works for development.

The server makes its VAPID key pair at the first start and keeps it in `persist/config/push.json`. Back it up with the rest of `persist/`: with a new key pair, every device must turn notifications on again. Payloads are encrypted for the device, so the push service of the browser vendor does not see the message text.
