---
title: Browser
description: The assistant's Chromium browser, how the user can watch it and take over, what stays between restarts and what the browser can reach. Read before using the browser.
order: 13
---

# Browser

The assistant's machine has a real Chromium browser with a screen. The assistant uses it for websites that need JavaScript, a login or clicks. You can watch the same window on the Browser page and use it yourself, for example for a CAPTCHA or a second factor.

## How to use it

Ask the assistant to do something on a website, for example "Book a table at this restaurant for Friday."

When a site needs a person, the assistant sends you a message that says what to do in the browser. Then it waits. Open the Browser page, select Show the browser, do the step and tell the assistant in the chat when you are done. The assistant does not use the browser until you reply.

The page says the browser is not running until the assistant uses it. The page never starts the machine. The clipboard works through the viewer's side panel only. The side panel also has the on-screen keyboard for phones. The viewer takes all keys while it has focus. Ctrl+Shift+1 moves focus back to the page. The screen is 1280x800 and the page scales it.

## How it works

The assistant controls Chromium with the [agent-browser](https://github.com/vercel-labs/agent-browser) CLI in `bash`. The first command starts a KasmVNC display, openbox and Chromium in the VM. `agent-browser skills get core` prints the guide for the CLI.

The browser stays open until the VM stops, `sandbox.idleStopSeconds` (default {{sandbox.idleStop}}, configurable) after the last use of the machine, so you have time to take over on the same page. An open viewer also keeps the VM up, but does not delay a server shutdown. When the VM stops, the browser closes and the page shows it as not running.

What stays between restarts:

- The profile is in `/app/browser/profile` (`persist/browser/` on the host). Logins and cookies stay and are backed up. Before the VM saves its disk, the server closes Chromium, so the latest cookies are written.
- Open tabs come back the next time the assistant uses the browser. Page state, such as a half-filled form, does not.

Downloads go to `/root/Downloads`. To give you a file, the assistant attaches it to a message. Chromium's password manager is off. The assistant types passwords with secret bindings, for example `agent-browser fill @e3 "$PASSWORD"` (see [Secrets](secrets.md)). It never asks for them in the chat.

The page relays the VNC WebSocket through the server at `/api/browser/viewer/websockify`, for signed-in users of the app's origin only. KasmVNC asks for a password that the VM makes each time the display starts. Only the relay sends it. The viewer's HTML and JavaScript come from the host copy that `sandbox:build` takes from the pinned KasmVNC package (`viewer-client/` in the image directory), not from the VM. The server adds a script that ignores messages from other origins and turns off WebRTC, and the frame cannot navigate the app page.

The browser has the same network rules as the VM (see [The assistant's machine](machine.md#network)), with one difference for HTTPS. Chromium sends HTTPS and secure WebSocket traffic through a proxy on the server at `browser-proxy.internal:3128`. The proxy opens a plain TCP tunnel to port 443 of a public address, so Chromium makes its own TLS connection with HTTP/2. Sites see a normal Chrome connection from the server's network. Bot checks such as Cloudflare block connections that the server makes on behalf of the VM, because these look like Node.js and not like Chrome. The server cannot inspect the tunnel, so secret placeholders in browser requests stay placeholders. Plain HTTP from the browser goes through the VM's normal network. Images built before the browser have no viewer files: rebuild the image and reset the VM to use the browser.

## Security

### What it protects against

- Code from the VM on the app's origin. The viewer files come from the host, with their own Content Security Policy and a sandboxed frame.
- Other pages and origins that try to control the viewer, and WebRTC requests from the viewer.
- Viewer access without a sign-in. The relay checks the session when it connects and again at an interval of {{browser.viewerSessionCheck}}.
- Other processes and pages in the VM that try to connect to the display. They do not have the viewer password.
- Browser requests to the app and to private networks.
- A VM that stays up forever because of the browser.

### What it does not protect against

- Logins in backups. Chromium has no keyring in the VM, so the cookies in the backup are not encrypted. Anyone with a backup can use the saved sessions. To sign out of everything, stop the server and delete `persist/browser/`.
- Open pages while the VM runs. Tabs keep their logged-in sessions until the VM stops: `sandbox.idleStopSeconds` after the last use, or later while the viewer is open or the assistant keeps the machine awake.
- You and the assistant at the same time. There is no lock. The chat is the only coordination.
- Prompt injection from page content. The assistant treats pages as data, but this is a rule for the model.
- Sites that detect automation, passkeys and hardware security keys. The VM has no authenticator.
- Chromium runs as root without its own sandbox. The VM is the boundary.
