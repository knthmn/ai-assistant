---
title: Security model
description: The trust model of the app, its boundaries and what it does not protect. Read before you connect accounts, give the assistant secrets or expose the app.
order: 1
---

# Security model

The app is for one owner. It assumes that the assistant can make mistakes and that outside content can try to control it. The controls keep credentials and the app itself out of the assistant's reach where possible. They do not make the assistant trustworthy.

## Trust model

- One owner. Only you sign in, with passkeys. Every signed-in session has full access. See [Sign-in with passkeys](setup/authentication.md#security).
- The assistant can be prompt-injected. Web pages, files, emails, webhook requests and agent reports can contain text that looks like instructions. The assistant treats them as data, but this is a rule for the model, not a technical control.
- The assistant is root in its own VM. The VM is the main boundary. The assistant can do anything inside it and can reach the internet. See [The assistant's machine](features/machine.md#security).
- Model keys, search keys, notification keys, OAuth client secrets and refresh tokens never enter the VM. The app sends the VM placeholders for secrets and OAuth tokens unless you approve reveal access. A command can obtain a new value before approval. Rejecting it does not undo copies in the VM or changes at the provider. See [Secrets](features/secrets.md#security) and [OAuth accounts](features/oauth.md#security).
- Nothing from the VM runs on the app's origin. Files from the chat, webhook responses and the browser viewer are served so that they cannot run script as you. See [Files in the chat](features/files.md#security), [Watches](features/watches.md#security), [Webhooks](features/webhooks.md#security) and [Browser](features/browser.md#security).
- The model provider sees everything that the assistant sees. See [Model providers](setup/models.md#security).

## Boundaries

| Boundary                    | What it keeps apart                                                             |
| --------------------------- | ------------------------------------------------------------------------------- |
| Passkey sign-in             | The app and everyone who is not the owner.                                      |
| The VM                      | The assistant and the host: host files, the app, the local network.             |
| Inject placeholders         | Secret values and the VM, for HTTPS requests to approved hosts.                 |
| Settings approval           | The assistant's declarations and their effect on credentials.                   |
| The webhook handler sandbox | Handler code and the server.                                                    |
| Content headers and CSP     | Content from the VM or from outside, and the app's origin.                      |
| User-only settings          | Your instructions, credentials and approvals, and the assistant's write access. |

## What the app does not protect against

- A prompt-injected assistant that misuses what it already has: revealed secrets, approved APIs, your files in `/mounts`, the browser's logins and HTTP and HTTPS access to the internet.
- Leaks of a value that the assistant changed or encoded. Redaction finds exact values only.
- Someone with shell access to the server.
- Someone with a copy of `persist/`. It holds the model, search and notification keys, the browser logins, the chat, the notes and the files in plain text. The encryption key protects only secret values, OAuth credentials and tokens, and webhook signing secrets.
- A stolen session cookie until it expires or you revoke it.
- A compromised server. The Android app runs the UI that the server sends, and that UI can use the native functions of the app, such as the camera and the share menu.
- Bugs in the VM software ([Gondolin](https://github.com/earendil-works/gondolin)) and in other dependencies.

## Feature pages

Each feature page has a Security section:

- [Chat](features/chat.md#security), [Files in the chat](features/files.md#security), [Notifications](features/notifications.md#security), [Activity](features/activity.md#security)
- [Instructions](features/instructions.md#security), [Memory](features/memory.md#security), [Skills](features/skills.md#security)
- [Agents](features/agents.md#security), [Timers](features/timers.md#security), [The assistant's machine](features/machine.md#security), [Keep the machine awake](features/keep-awake.md#security), [Browser](features/browser.md#security), [Web search and page reading](features/web.md#security)
- [Secrets](features/secrets.md#security), [OAuth accounts](features/oauth.md#security), [Webhooks](features/webhooks.md#security)
