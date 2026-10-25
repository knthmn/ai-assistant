---
title: Browser
description: The assistant's Chromium browser, how the user can watch it and take over, and what the browser can reach. Read before using the browser.
order: 7
---

# Browser

The VM has a headed Chromium. The assistant controls it with the [agent-browser](https://github.com/vercel-labs/agent-browser) CLI in `bash`; the first command starts a KasmVNC display, openbox and Chromium in the VM. The Browser page shows the same window after the user selects Show the browser, so the user can watch it and use it, for example for a CAPTCHA or a second factor. The page says the browser is not running until the assistant uses it, and it never starts the VM.

- After the last `agent-browser` command, or after the user closes the viewer, the VM stays up for `sandbox.browserIdleStopSeconds` (default {{sandbox.browserIdleStop}}) instead of `sandbox.idleStopSeconds`, so the user has time to take over on the same page. The VM counts this from what the browser reports, but never stays up longer than that per idle period. An open viewer also keeps the VM up, but does not delay a server shutdown.
- The profile is in `/persist/browser/profile` (`persist/sandbox/browser/` on the host), so logins and open tabs survive a restart and are backed up. Chromium has no keyring in the VM, so the cookies in the backup are not encrypted. To sign out of everything, stop the server and delete `persist/sandbox/browser/`.
- Downloads go to `/root/Downloads`. Chromium's password manager is off: the assistant types credentials with secret bindings (see [Secrets](secrets.md)).
- Before the VM saves its disk, the server closes Chromium, so the latest cookies are written.
- The page relays the VNC WebSocket through the server at `/api/browser/viewer/websockify`, for signed-in users of the app's origin only. KasmVNC asks for a password that the VM makes each time the display starts; only the relay sends it, so other local processes and pages inside the VM cannot connect.
- The viewer's HTML and JavaScript come from the host copy that `sandbox:build` takes from the pinned KasmVNC package (`viewer-client/` in the image directory), not from the VM, so the VM cannot run code on the app's origin. The server adds a script that ignores messages from other origins and turns off WebRTC, and the frame cannot navigate the app page.
- The screen is 1280x800 and the page scales it. The clipboard works through the viewer's side panel only. The side panel also has the on-screen keyboard for phones. The viewer takes all keys while it has focus; Ctrl+Shift+1 moves focus back to the page.
- The VM cannot reach the app's host name (`ORIGIN`) or the addresses of the machine the server runs on (in Docker, the container). Gondolin also blocks private and loopback addresses, and requests whose `Host` header does not match the URL. Other sites on the same addresses as the app, for example behind the same CDN, stay reachable: the server answers only requests for its own host name (see [Install with Docker](../setup/install.md#reverse-proxy)), so another name or a raw address does not reach the app. Other public services on the Docker host's public address are reachable, as they are from the internet.
- Images built before the browser have no viewer files: rebuild the image and reset the VM to use the browser.
