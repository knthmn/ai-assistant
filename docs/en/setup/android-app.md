---
title: Android app
description: The Android app that shows the server in a native shell, how it opens without the server, signs in, gets notifications, receives shared files and downloads files, and what it cannot do yet.
order: 5
---

# Android app

The Android app is a native shell around the web app. It loads the server at the origin it was built for, so web changes need no new app. It keeps a copy of the UI on the phone. It adds passkey sign-in in the app, [notifications](../features/notifications.md) through Firebase Cloud Messaging (FCM), the Android share menu, file downloads and the Android back button. The app is built from `packages/mobile` and installed by hand. There is no store release and no iOS app yet.

## Server setup

1. Add the app to `nativeApps.android` in `config.json` with its package name and the SHA-256 fingerprint of its signing certificate (see [config.json](configuration.md#configjson)). Restart the server. The server then serves `/.well-known/assetlinks.json`, which lets the app use the passkeys of the server's domain.
2. For notifications, put the key of a Firebase service account with the Firebase Cloud Messaging role in `persist/config/fcm-service-account.json` and restart the server. Without the file, Settings in the app says that the server cannot send notifications to the app.

## How to use it

Open the app and sign in with a passkey of the server's domain. A passkey saved in the Google Password Manager works in the app. The app has its own sign-in, separate from the browser. Turn on notifications in Settings > General like in a browser.

Files that the browser downloads go to the Downloads folder through the Android download manager. **Take photo** in the chat's paperclip menu opens the Android camera app (see [Files in the chat](../features/files.md)). Links to other sites open in the default browser.

The app is a target in the Android share menu. Share files, links or text from another app to it, while it is closed or open. The app opens the main chat and adds the shared files to the attachments of the draft and the shared text to the end of the draft text. Nothing is sent until the user sends the draft, so the user can add text or remove files first. To put the message in a thread, the user moves it after sending. The limits of a message apply: the app drops files larger than {{files.maxSize}} and files over the count of {{files.perMessage}}, and shows a message below the composer.

## The saved UI

The first time the app opens, it saves the UI on the phone. After that it starts from this copy, also when the server does not answer. Browsers that open the web app save the same copy.

- **Without the server:** the app shows "Can't reach the server" with **Try again**. Being offline never signs you out. If no copy is saved yet, a page inside the app shows the same message.
- **After an update of the server:** at the next start, the app downloads the changed files and reloads once. Unsent drafts stay. If you start to use the app before the download ends, it does not reload and uses the new UI at the next start. If the download stops, the app continues with the old UI.

The copy holds only the UI, no chats and no account data. Signing out does not delete it. Signing out in the app also clears the files that the app cached from the server.

## Limits

- The chat needs the server. Offline, the app shows only the message above.
- OAuth accounts cannot be connected or reconnected in the app. Use a browser for that.
- While the app is in the foreground but not on the chat, Android does not show notifications.
- When Android closes the app while the camera app is open, which happens most on phones with little memory, the photo is lost. Take it again.
- A share works only after sign-in. When the app shows the sign-in page, the shared files wait until the user signs in.
