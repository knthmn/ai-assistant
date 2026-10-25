---
title: Configuration and data
description: Where the app keeps its data, what to back up, config.json, the encryption key and the time zone.
order: 2
---

# Configuration and data

## Data directory

The server keeps all of its data under `DATA_DIR`. Each subdirectory has one role:

| Directory  | Contents                                                                               | Backup                         |
| ---------- | -------------------------------------------------------------------------------------- | ------------------------------ |
| `persist/` | Configuration (`config/`), databases (`db/`), chat files and the assistant's files     | Back up                        |
| `mounts/`  | Bind-mounted user files                                                                | Backed up by their owner       |
| `cache/`   | Regenerable files. Deleting `cache/sandbox/root.qcow2` resets the assistant's machine. | Do not back up, safe to delete |
| `scratch/` | Temporary files                                                                        | Do not back up, safe to delete |

To back up the app, back up `persist/` only.

- `persist/db/app.sqlite` is the app database: chat messages, notes, activity, timers, webhooks, encrypted secrets, and OAuth integrations with encrypted credentials and tokens.
- `persist/db/agent.sqlite` is the assistant's transcript, including its subagents.
- `persist/config/auth.json` holds the model credentials, and `persist/config/models.json` the chosen models and provider options.
- `persist/config/web.json` holds the web search settings and keys, and `persist/config/push.json` the notification keys.
- `persist/config/instructions.md` holds your [instructions](../features/instructions.md) for the assistant.
- `persist/uploads/` holds the [files from the chat](../features/files.md).
- `persist/sandbox/` holds the files the assistant keeps in `/persist` on its machine, including its [skills](../features/skills.md) and the browser profile.

## config.json

The server reads its configuration from `persist/config/config.json` at startup. If the file is missing, the server writes the defaults. If the file or a data directory is invalid, the production server exits at startup. Restart the server after a change.

The `sandbox` block sets the assistant's machine:

| Setting                  | Default                            | Meaning                                                            |
| ------------------------ | ---------------------------------- | ------------------------------------------------------------------ |
| `memory`                 | {{sandbox.memory}}                 | Memory of the VM.                                                  |
| `cpus`                   | {{sandbox.cpus}}                   | CPUs of the VM.                                                    |
| `diskSize`               | {{sandbox.diskSize}}               | Size of the VM disk.                                               |
| `idleStopSeconds`        | {{sandbox.idleStop}}               | The VM stops after this time without use.                          |
| `browserIdleStopSeconds` | {{sandbox.browserIdleStop}}        | The VM stays up this long after the last browser use.              |
| `maxKeepAwakeMinutes`    | {{sandbox.maxKeepAwake}}           | The longest time the assistant can keep the VM awake in one lease. |
| `allowSoftwareEmulation` | {{sandbox.allowSoftwareEmulation}} | Run the VM without hardware acceleration, about ten times slower.  |

## Encryption key

The server needs `SECRETS_ENCRYPTION_KEY`, a random {{secrets.encryptionKeyBytes}}-byte key in base64. It encrypts the assistant's secrets, the OAuth client secrets and tokens, and the webhook signing secrets in the database. Keep it out of Git and out of `DATA_DIR`. Make one with:

```sh
openssl rand -base64 {{secrets.encryptionKeyBytes}}
```

The server does not start without a valid key, or with a key that cannot decrypt the stored secrets. Keep a copy of the key apart from the backups of `persist/`, for example in a password manager. A restored database needs the same key, and the stored secret values are lost without it. The key cannot be rotated yet.

## Time zone

The time header of each message and the timers use the time zone of the server process. Set `TZ` (for example `TZ=Australia/Melbourne`) where the server runs in UTC. A change of `TZ` applies at the next start: recurring timers keep their local time in the new zone, and one-time timers keep their instant.
