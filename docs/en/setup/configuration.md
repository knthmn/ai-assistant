---
title: Configuration and data
description: Where the app keeps its data, what to back up, config.json, the encryption key and the time zone.
order: 2
---

# Configuration and data

## Data directory

The server keeps all of its data under `DATA_DIR`. Each subdirectory has one role:

| Directory  | Contents                                                                                                                                                                | Backup                   |
| ---------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------ |
| `persist/` | Configuration (`config/`), databases (`db/`), chat files and the assistant's files                                                                                      | Back up                  |
| `mounts/`  | Bind-mounted user files                                                                                                                                                 | Backed up by their owner |
| `local/`   | The assistant's machine (guest images and saved disk), the rendered docs, the app's commands for the machine, image thumbnails, link preview images and temporary files | Do not back up           |

`local/` can be deleted while the server is stopped. The server writes the docs and the app's commands again at the next start and makes thumbnails again when the chat needs them (link preview images are not made again: those cards show without an image), but the guest image must be built again, and the assistant's machine starts fresh: everything it installed is lost (see [Reset](../features/machine.md#reset)).

To back up the app, back up `persist/` only.

- `persist/db/app.sqlite` is the app database: chat messages, notes, activity, timers, watches, webhooks, encrypted secrets, and OAuth integrations with encrypted credentials and tokens.
- `persist/db/agent.sqlite` is the assistant's transcript, including its agents.
- `persist/config/auth.json` holds the model credentials, and `persist/config/models.json` the chosen models, the provider options and the [OpenAI-compatible endpoints](models.md#openai-compatible-endpoints).
- `persist/config/web.json` holds the web search settings and keys, and `persist/config/push.json` the notification keys. `persist/config/fcm-service-account.json` is the optional Firebase service account for the [Android app](android-app.md).
- `persist/config/instructions.md` holds your [instructions](../features/instructions.md) for the assistant.
- `persist/uploads/` holds the [files from the chat](../features/files.md).
- `persist/workspace/` holds the files the assistant keeps in `/workspace` on its machine.
- `persist/skills/` holds the assistant's [skills](../features/skills.md), and `persist/browser/` the [browser](../features/browser.md) profile.

## config.json

The server reads its configuration from `persist/config/config.json` at startup. If the file is missing, the server writes the defaults. If the file or a data directory is invalid, the production server exits at startup. Restart the server after a change.

The `sandbox` block sets the assistant's machine:

| Setting                  | Default                            | Meaning                                                                                           |
| ------------------------ | ---------------------------------- | ------------------------------------------------------------------------------------------------- |
| `memory`                 | {{sandbox.memory}}                 | Memory of the VM.                                                                                 |
| `cpus`                   | {{sandbox.cpus}}                   | CPUs of the VM.                                                                                   |
| `diskSize`               | {{sandbox.diskSize}}               | Size of the VM disk.                                                                              |
| `idleStopSeconds`        | {{sandbox.idleStop}}               | The VM stops after this time without use, unless the browser has open tabs.                       |
| `maxKeepAwakeMinutes`    | {{sandbox.maxKeepAwake}}           | The longest keep-awake time the assistant can set at once. At most {{sandbox.maxKeepAwakeLimit}}. |
| `allowSoftwareEmulation` | {{sandbox.allowSoftwareEmulation}} | Run the VM without hardware acceleration, about ten times slower.                                 |
| `allowedInternalHosts`   | {{sandbox.allowedInternalHosts}}   | Host names that the VM can reach on private addresses. See below.                                 |

`allowedInternalHosts` lists exact host names, for example `["vault.example.com"]`, with no wildcards. The VM can then reach these names on ports 80 and 443 when they resolve to a private (`10.0.0.0/8`, `172.16.0.0/12`, `192.168.0.0/16`), shared (`100.64.0.0/10`, used by Tailscale) or unique local IPv6 address. The browser reaches them on port 443. Use it for self-hosted services that the server's DNS points to a LAN or VPN address. Loopback, link-local, the addresses of the machine the server runs on (in Docker, the container) and the app's host name stay blocked. In Docker, the Docker host's own LAN or VPN addresses are not blocked, so a listed name that points to the Docker host reaches every service on its ports 80 and 443 that answers for that name. List only names whose DNS you control.

The `nativeApps` block lists the native apps that may use the server's passkeys and links. Each entry in `android` has the `packageName` of the app and the `sha256CertFingerprints` of its signing certificates, as upper-case hex pairs separated by colons. The server serves them in `/.well-known/assetlinks.json` and accepts passkey sign-ins from these apps. See [Android app](android-app.md).

```json
{
  "nativeApps": {
    "android": [
      {
        "packageName": "app.example.assistant",
        "sha256CertFingerprints": ["05:30:EA:…:F2"]
      }
    ]
  }
}
```

The `linkPreviews` block has one setting, `enabled` (default `true`). With `false`, the server loads no [link previews](../features/chat.md#link-previews).

## Encryption key

The server needs `SECRETS_ENCRYPTION_KEY`, a random {{secrets.encryptionKeyBytes}}-byte key in base64. It encrypts the assistant's secrets, the OAuth client secrets and tokens, and the webhook signing secrets in the database. Keep it out of Git and out of `DATA_DIR`. Make one with:

```sh
openssl rand -base64 {{secrets.encryptionKeyBytes}}
```

The server does not start without a valid key, or with a key that cannot decrypt the stored secrets. Keep a copy of the key apart from the backups of `persist/`, for example in a password manager. A restored database needs the same key, and the stored secret values are lost without it. The key cannot be rotated yet.

## Time zone

The time header of each message and the timers use the time zone of the server process. Set `TZ` (for example `TZ=Australia/Melbourne`) where the server runs in UTC. A change of `TZ` applies at the next start: recurring timers keep their local time in the new zone, and one-time timers keep their instant.
